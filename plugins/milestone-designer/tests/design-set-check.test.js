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
const { commands } = require(SCRIPT);

const temp = tempPool();
const repoOf = repoPool();

const BOM = String.fromCharCode(0xfeff);
const RUNTIME = ".milestone-config/.runtime/designer";
const RULE_LINE = /^[a-z]+(-[a-z]+)+: /;

const SPEC = `Status: approved 2026-12-01
Brief: docs/designs/login/brief.md

## Flows
Sign in, then land on the home screen.

## Per-screen layout
### login
A form with a button.

## Required states
Empty, loading, error.

## Affordances
| Platform | Control | Notes |
|---|---|---|
| web | \`Button\` | Submit |
| web | \`TextInput\` | Email |

## Pattern to mirror
The settings screen.

## Gap resolutions
| Question | Resolution |
|---|---|
| Remember me | answered: yes |

## Copy
| Old | New |
|---|---|
| Sign in | Log in |
`;

const SCREEN = '<!doctype html><html><head><style>body{margin:0}</style></head><body><a href="#">Back</a><button>Go</button></body></html>\n';
const ROW = "| web | `TextInput` | Email |";

const MINIMAL = `Brief: #12

## Flows
x

## Per-screen layout
x

## Required states
x

## Affordances
| Control |
|---|
| \`Button\` |

## Pattern to mirror
x

## Gap resolutions
x
`;

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

// A swap that finds nothing would leave a valid set and make its test pass for the wrong reason.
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
  return { repo, name };
}

function check(repo, args, cwd = repo.root) {
  const out = spawnSync(process.execPath, [SCRIPT, "check", ...args], { cwd, env: repo.env, encoding: "utf8" });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

const lines = (out) => out.stderr.split("\n").filter((l) => l !== "");
const rules = (out) => lines(out).map((l) => l.split(":")[0]);

function passes(files) {
  const { repo, name } = stage(files);
  const out = check(repo, [name]);
  assert.deepEqual([out.status, out.stdout, out.stderr], [0, "ok\n", ""]);
}

function fails(files, expected) {
  const { repo, name } = stage(files);
  const out = check(repo, [name]);
  assert.equal(out.status, 1, out.stderr + out.stdout);
  assert.equal(out.stdout, "");
  assert.deepEqual(rules(out), expected, out.stderr);
  for (const line of lines(out)) assert.match(line, RULE_LINE);
  return out;
}

const withScreen = (html, spec = SPEC) => ({ "spec.md": spec, "screens/login.html": html });
const withRow = (row) => ({ "spec.md": swap(SPEC, ROW, row), "screens/login.html": SCREEN });

test("commands holds check", () => {
  assert.equal(typeof commands.check, "function");
});

test("a set that meets the contract exits 0 and prints ok on stdout", () => {
  passes({ "spec.md": SPEC, "screens/login.html": SCREEN, "review.html": "<p>review page</p>\n" });
});

test("a set with no screens, no Status line, no Copy, no custom row and no parked row exits 0", () => {
  passes({ "spec.md": MINIMAL });
});

test("a set read with CRLF line ends passes", () => {
  passes({ "spec.md": SPEC.replace(/\n/g, "\r\n"), "screens/login.html": SCREEN.replace(/\n/g, "\r\n") });
});

test("no slug argument, a second argument or a slug outside the pattern exits 2 with one stderr line and no rule name", () => {
  const repo = sharedRepo();
  for (const args of [[], ["a", "b"], ["Bad_Slug"], ["../x"], ["-a"], [""], ["a/b"], ["a.b"]]) {
    const out = check(repo, args);
    assert.equal(out.status, 2, `${JSON.stringify(args)} ${out.stderr}`);
    assert.equal(out.stdout, "");
    assert.equal(lines(out).length, 1, out.stderr);
    assert.doesNotMatch(out.stderr, RULE_LINE);
  }
});

test("a slug with no staged set exits 2 with one stderr line and no rule name", () => {
  const out = check(sharedRepo(), ["never-staged"]);
  assert.equal(out.status, 2, out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(lines(out).length, 1);
  assert.doesNotMatch(out.stderr, RULE_LINE);
});

test("a staging folder with no spec.md fails missing-spec", () => {
  fails({ "review.html": "<p>x</p>\n" }, ["missing-spec"]);
});

test("a missing heading, a missing Brief: line and an empty Brief: value fail by name", () => {
  fails({ "spec.md": swap(SPEC, "## Required states\nEmpty, loading, error.\n\n", ""), "screens/login.html": SCREEN }, ["missing-heading"]);
  fails({ "spec.md": swap(SPEC, "Brief: docs/designs/login/brief.md\n", ""), "screens/login.html": SCREEN }, ["missing-brief-line"]);
  fails({ "spec.md": swap(SPEC, "Brief: docs/designs/login/brief.md", "Brief:   "), "screens/login.html": SCREEN }, ["missing-brief-line"]);
  fails({ "spec.md": swap(SPEC, "Sign in, then", "Brief: #1\nSign in, then").replace("Brief: docs/designs/login/brief.md\n", ""), "screens/login.html": SCREEN }, ["missing-brief-line"]);
});

test("a renamed heading fails renamed-heading naming both texts, and only an expected heading that is missing counts", () => {
  const out = fails({ "spec.md": swap(SPEC, "## Required states", "## States"), "screens/login.html": SCREEN }, ["renamed-heading"]);
  assert.match(out.stderr, /"## States"/);
  assert.match(out.stderr, /"## Required states"/);
  const tail = swap(SPEC, /## Gap resolutions[^]*/.exec(SPEC)[0], "## Resolutions\nx\n");
  fails({ "spec.md": tail, "screens/login.html": SCREEN }, ["renamed-heading"]);
});

test("unlisted headings between or after the six are ignored when all six are present in order", () => {
  const spec = swap(swap(SPEC, "## Pattern to mirror", "## Notes\nx\n\n## Pattern to mirror"), "## Copy", "## Appendix\nx\n\n## Copy");
  passes({ "spec.md": `${spec}\n## Later\nx\n`, "screens/login.html": SCREEN });
});

test("headings out of order, and Copy before Gap resolutions, fail heading-order", () => {
  const a = swap(swap(SPEC, "## Required states", "## TMP"), "## Flows", "## Required states");
  fails({ "spec.md": swap(a, "## TMP", "## Flows"), "screens/login.html": SCREEN }, ["heading-order"]);
  const copyFirst = swap(swap(SPEC, "## Gap resolutions", "## Copy\nx\n\n## Gap resolutions"), "\n## Copy\n| Old", "\n## Other\n| Old");
  fails({ "spec.md": copyFirst, "screens/login.html": SCREEN }, ["heading-order"]);
});

test("a heading inside a fenced code block is not a heading", () => {
  const spec = swap(SPEC, "## Required states\nEmpty, loading, error.\n", "```\n## Required states\n```\n");
  fails({ "spec.md": spec, "screens/login.html": SCREEN }, ["missing-heading"]);
});

test("a Status: line must read Status: approved <YYYY-MM-DD>, and an absent one passes", () => {
  for (const bad of ["Status: draft", "Status: approved", "Status: approved 2026-1-1", "Status: approved 2026-12-01 x"]) {
    fails({ "spec.md": swap(SPEC, "Status: approved 2026-12-01", bad), "screens/login.html": SCREEN }, ["bad-status-line"]);
  }
  passes({ "spec.md": swap(SPEC, "Status: approved 2026-12-01\n", ""), "screens/login.html": SCREEN });
});

test("a spec.md that starts with a BOM fails spec-bom and nothing else", () => {
  fails({ "spec.md": BOM + SPEC, "screens/login.html": SCREEN }, ["spec-bom"]);
  fails({ "spec.md": BOM + MINIMAL }, ["spec-bom"]);
});

test("an empty Control cell, including a row too short to hold one, fails empty-control", () => {
  fails(withRow("| web |  | Email |"), ["empty-control"]);
  fails(withRow("| web |"), ["empty-control"]);
});

test("a Control cell that is neither one backticked name nor a custom: form fails unnamed-control", () => {
  fails(withRow("| web | TextInput | Email |"), ["unnamed-control"]);
  fails(withRow("| web | `TextInput` (iOS) | Email |"), ["unnamed-control"]);
  fails(withRow("| web | `A` and `B` | Email |"), ["unnamed-control"]);
});

test("a custom: cell passes with each of the three reasons and fails with none of them", () => {
  passes(withRow("| web | custom: Sheet none found: searched src/ui for a sheet | Email |"));
  passes(withRow("| web | custom: Sheet recorded: .project/conventions.md#Controls | Email |"));
  passes(withRow('| web | custom: Sheet asked: "use a sheet" | Email |'));
  for (const cell of [
    "custom: Sheet",
    "custom: Sheet none found:",
    "custom: Sheet recorded:   ",
    "custom: Sheet asked: use a sheet",
    'custom: Sheet asked: ""',
    "custom: none found: searched src/ui",
    "custom: Sheet because I said so",
    "`custom: Sheet none found: searched src/ui`",
    "  `custom: Sheet`",
    "custom:Sheet none found: searched",
  ]) {
    fails(withRow(`| web | ${cell} | Email |`), ["custom-no-reason"]);
  }
});

test("an escaped pipe stays inside its cell", () => {
  passes(withRow("| web | `Tab\\|Bar` | Email \\| phone |"));
});

test("an Affordances section with no table, no separator row or no Control column fails missing-control-column", () => {
  const table = /\| Platform[^]*?\n\n/.exec(SPEC)[0];
  fails({ "spec.md": swap(SPEC, table, "Prose only.\n\n"), "screens/login.html": SCREEN }, ["missing-control-column"]);
  fails({ "spec.md": swap(SPEC, "|---|---|---|\n", ""), "screens/login.html": SCREEN }, ["missing-control-column"]);
  fails({ "spec.md": swap(SPEC, "| Platform | Control | Notes |", "| Platform | Widget | Notes |"), "screens/login.html": SCREEN }, ["missing-control-column"]);
  fails({ "spec.md": swap(SPEC, "| Platform | Control | Notes |", "| Platform | control | Notes |"), "screens/login.html": SCREEN }, ["missing-control-column"]);
});

test("a (DESTRUCTIVE) row passes only with a confirm step in a cell of its row", () => {
  fails(withRow("| web | `Button` | Delete account (DESTRUCTIVE) |"), ["destructive-no-confirm"]);
  fails(withRow("| web | `Button` | Delete account (DESTRUCTIVE) | Shows a dialog |"), ["destructive-no-confirm"]);
  passes(withRow("| web | `Button` | Delete account (DESTRUCTIVE) | A Confirm dialog first |"));
  passes(withRow("| web | `Button` | Delete account (DESTRUCTIVE) confirmed by a dialog |"));
  passes(withRow("| web | `Button` | Delete account (destructive) |"));
});

test("a listed screen with no file fails listed-screen-no-file, and a file with no listed screen fails screen-file-not-listed", () => {
  const out = fails({ "spec.md": SPEC }, ["listed-screen-no-file"]);
  assert.match(out.stderr, /login/);
  const extra = fails({ "spec.md": SPEC, "screens/login.html": SCREEN, "screens/orphan.html": SCREEN }, ["screen-file-not-listed"]);
  assert.match(extra.stderr, /orphan/);
  passes({ "spec.md": SPEC, "screens/login.html": SCREEN, "screens/notes.txt": "not a screen\n" });
});

test("a screen named in backticks in a parked row with a file fails parked-screen-drawn in place of screen-file-not-listed", () => {
  const parked = swap(SPEC, "| Remember me | answered: yes |", "| Help | parked, needs input: what does `help` link to |");
  passes({ "spec.md": parked, "screens/login.html": SCREEN });
  const out = fails({ "spec.md": parked, "screens/login.html": SCREEN, "screens/help.html": SCREEN }, ["parked-screen-drawn"]);
  assert.match(out.stderr, /help/);
  fails({ "spec.md": parked, "screens/login.html": SCREEN, "screens/other.html": SCREEN }, ["screen-file-not-listed"]);
});

test("a script tag or an on<event> attribute in a screen fails screen-script, matched case-insensitively", () => {
  for (const html of [
    "<p>x</p><script>go()</script>",
    "<ScRiPt>go()</ScRiPt>",
    '<button onclick="go()">x</button>',
    "<button ONCLICK=go()>x</button>",
    "<a/onmouseover=go()>x</a>",
  ]) {
    fails(withScreen(html), ["screen-script"]);
  }
  passes(withScreen('<p title="onclick=go()">Turn on = yes</p><input once>'));
});

test("an external reference in a screen fails screen-external-reference, and # and data: targets pass", () => {
  for (const html of [
    '<img src="https://x.test/a.png">',
    "<A HREF='/other.html'>x</A>",
    "<img src=a.png>",
    '<img srcset="a.png 1x">',
    '<form action="/post"></form>',
    '<style>div{background:url( "x.png" )}</style>',
    '<style>@import "a.css";</style>',
    "<style>@import url('a.css');</style>",
    '<div style="background:url(https://x.test/a.png)"></div>',
    '<a href="javascript:void(0)">x</a>',
  ]) {
    fails(withScreen(html), ["screen-external-reference"]);
  }
  for (const html of [
    '<a href="#">x</a>',
    '<a href="#top">x</a>',
    '<img src="data:image/png;base64,AAAA">',
    "<style>div{fill:url(#g)}</style>",
    "<style>div{background:url( 'data:image/png;base64,AA' )}</style>",
    '<a data-href="x" title="see src=x">x</a>',
  ]) {
    passes(withScreen(html));
  }
});

const external = (html) => fails(withScreen(html), ["screen-external-reference"]);

test("a URL-valued attribute outside src, href, srcset and action fails screen-external-reference", () => {
  for (const html of [
    '<div data="x.swf"></div>',
    '<video poster="x.png"></video>',
    '<button formaction="/post">x</button>',
    '<table><tr><td background="x.png">x</td></tr></table>',
    '<a ping="https://x.test/p">x</a>',
    '<svg><use xlink:href="x.svg#a"/></svg>',
    '<div codebase="x"></div>',
    '<blockquote cite="https://x.test/q">x</blockquote>',
    '<img longdesc="d.html">',
    '<div manifest="m.appcache"></div>',
    '<div archive="a.jar"></div>',
    '<img lowsrc="a.png">',
    '<img dynsrc="a.avi">',
    '<x-widget XLINK:HREF="x.svg">x</x-widget>',
    '<div foohref="x"></div>',
  ]) {
    external(html);
  }
});

test("a tag that loads or navigates by design fails screen-external-reference, and an iframe with srcdoc fails screen-script too", () => {
  for (const html of [
    "<iframe></iframe>",
    "<frameset></frameset>",
    "<frame>",
    "<object></object>",
    "<embed>",
    "<applet></applet>",
    "<base>",
    "<portal></portal>",
    '<meta http-equiv="refresh" content="0">',
    "<META HTTP-EQUIV=refresh>",
  ]) {
    external(html);
  }
  fails(withScreen('<iframe srcdoc="&lt;p&gt;x&lt;/p&gt;"></iframe>'), ["screen-script", "screen-external-reference"]);
  passes(withScreen('<meta charset="utf-8"><meta name="viewport" content="width=device-width">'));
});

test("an entity-encoded value is decoded before it is judged, and an undecoded name counts as external", () => {
  for (const html of [
    '<div style="background:u&#114;l(https://x.test/a.png)"></div>',
    '<div style="background:u&#x72;l(&#x68;ttps://x.test/a.png)"></div>',
    '<div style="background:url&lpar;https://x.test/a.png&rpar;"></div>',
    '<div style="background:&bsol;75 rl(https://x.test/a.png)"></div>',
    '<a href="#&bsol;x">x</a>',
    '<svg><style>@&#105;mport "a.css";</style></svg>',
  ]) {
    external(html);
  }
  passes(withScreen('<a href="&#35;top">x</a><a href="&#x23;">x</a><p title="&amp;">x</p>'));
  passes(withScreen('<div style="font-family:&quot;Segoe UI&quot;,sans-serif"></div>'));
});

test("a data: target is allowed only for png, gif, jpeg and webp images", () => {
  for (const html of [
    '<img src="data:text/html,x">',
    '<img src="data:image/svg+xml;base64,AAAA">',
    '<a href="data:text/html;base64,AAAA">x</a>',
    '<img src="DATA:image/svg+xml,x">',
    '<img src="data:image/pngx;base64,AAAA">',
    '<img src=" data:text/html,x">',
    '<img src="&#x20;data:image/svg+xml,x">',
    "<style>div{background:url(data:image/svg+xml,x)}</style>",
    "<style>div{background:url( 'data:text/html,x' )}</style>",
    '<img srcset="data:image/png;base64,AA, https://x.test/a.png 2x">',
  ]) {
    external(html);
  }
});

test("a CSS escape is unescaped before url(, image-set( and @import are looked for, and @import with any target is external", () => {
  for (const html of [
    "<style>div{background:\\75 rl(https://x.test/a.png)}</style>",
    "<style>div{background:\\000075rl(https://x.test/a.png)}</style>",
    "<style>div{background:u\\rl(https://x.test/a.png)}</style>",
    "<style>div{background:ur\\6c (https://x.test/a.png)}</style>",
    '<div style="background:\\75 rl(https://x.test/a.png)"></div>',
    '<style>@\\69mport "a.css";</style>',
    '<style>@import "#x";</style>',
    "<style>@import url(#x);</style>",
    "<style>@import url('data:image/png;base64,AA');</style>",
    '<style>div{background:image-set("a.png" 1x)}</style>',
    '<style>div{background:-webkit-image-set("a.png" 1x)}</style>',
  ]) {
    external(html);
  }
});

test("an animate or set element that animates href or xlink:href has its to, from and values judged", () => {
  for (const html of [
    '<svg><a><animate attributeName="href" to="https://x.test/"/></a></svg>',
    '<svg><a><set attributeName="xlink:href" to="x.html"/></a></svg>',
    '<svg><a><animate attributeName="XLINK:HREF" from="#a" to="x.html"/></a></svg>',
    '<svg><a><animate attributeName="href" values="#a;https://x.test/"/></a></svg>',
    '<svg><a><animate attributeName="href" from="https://x.test/" to="#a"/></a></svg>',
    '<svg><a><animate attributeName="href" to="data:text/html,x"/></a></svg>',
  ]) {
    external(html);
  }
  passes(withScreen('<svg><a><animate attributeName="href" values="#a;#b;" to="#c"/><set attributeName="fill" to="red"/></a></svg>'));
});

test("an unquoted value that holds a quote does not hide the tag from the check", () => {
  external('<img src=https://x.test/a"b><p class="x">hi</p>');
  external("<p>x</p><img src=https://x.test/a.png title='");
});

test("an allowed data:image target and a # link still pass", () => {
  passes(withScreen([
    '<img src="data:image/png;base64,AAAA">',
    '<img src="data:image/gif;base64,AAAA">',
    '<img src="data:image/jpeg;base64,AAAA">',
    '<img src="DATA:image/webp;base64,AAAA">',
    '<img srcset="data:image/png;base64,AAAA 2x">',
    '<a href="#top">Top</a>',
    '<svg><use href="#a"/><use xlink:href="#b"/></svg>',
    "<style>div{background:url(data:image/png;base64,AA)}</style>",
    '<div style="background:url(#g)"></div>',
  ].join("\n")));
});

test("one run prints every failure, each as one rule: detail line on stderr", () => {
  const spec = swap(swap(SPEC, "Brief: docs/designs/login/brief.md\n", ""), "Status: approved 2026-12-01", "Status: draft");
  const { repo, name } = stage({
    "spec.md": swap(spec, ROW, "| web |  | Email |"),
    "screens/login.html": "<script>x()</script>",
    "screens/orphan.html": '<img src="http://x.test/a.png">',
  });
  const out = check(repo, [name]);
  assert.equal(out.status, 1);
  assert.equal(out.stdout, "");
  assert.deepEqual(rules(out).sort(), ["bad-status-line", "empty-control", "missing-brief-line", "screen-external-reference", "screen-file-not-listed", "screen-script"]);
  for (const line of lines(out)) assert.match(line, RULE_LINE);
});

function tree(dir) {
  const rows = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(d, e.name);
      const st = fs.lstatSync(full);
      rows.push(`${path.relative(dir, full).split(path.sep).join("/")} ${st.isDirectory() ? "dir" : `${st.mtimeMs}:${fs.readFileSync(full).toString("base64")}`}`);
      if (e.isDirectory()) walk(full);
    }
  };
  walk(dir);
  return rows.join("\n");
}

test("a staged set seeded from a failing committed set is reported, and the staged and committed sets stay byte for byte", () => {
  const repo = repoOf();
  const committed = path.join(repo.root, "docs", "designs", "login");
  write(repo.root, "docs/designs/login/spec.md", swap(SPEC, "Brief: docs/designs/login/brief.md\n", ""));
  write(repo.root, "docs/designs/login/screens/login.html", "<script>x()</script>");
  repo.git(["add", "--", "docs"]);
  repo.git(["commit", "-m", "add a failing set"]);
  const staged = path.join(repo.root, ...RUNTIME.split("/"), "login");
  fs.mkdirSync(path.dirname(staged), { recursive: true });
  fs.cpSync(committed, staged, { recursive: true });
  const before = [tree(committed), tree(staged)];
  const out = check(repo, ["login"]);
  assert.equal(out.status, 1);
  assert.deepEqual(rules(out).sort(), ["missing-brief-line", "screen-script"]);
  assert.deepEqual([tree(committed), tree(staged)], before);
  assert.equal(repo.git(["status", "--porcelain", "--", "docs"]), "");
});

test("a tracked file under the runtime folder stops the run with exit 1, the child's line and no rule name", () => {
  const repo = repoOf();
  write(repo.root, `${RUNTIME}/tracked/spec.md`, MINIMAL);
  repo.git(["add", "-f", "--", RUNTIME]);
  const out = check(repo, ["tracked"]);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(lines(out).length, 1, out.stderr);
  assert.doesNotMatch(out.stderr, RULE_LINE);
});

test("check works from a folder below the repo root", () => {
  const repo = sharedRepo();
  const { name } = stage({ "spec.md": MINIMAL });
  const sub = path.join(repo.root, "nested");
  fs.mkdirSync(sub, { recursive: true });
  const out = check(repo, [name], sub);
  assert.deepEqual([out.status, out.stdout, out.stderr], [0, "ok\n", ""]);
});

test("the contract lists each rule of check, and the plugin copy is the same file", () => {
  const repoRoot = path.resolve(PLUGIN, "..", "..");
  const text = fs.readFileSync(path.join(repoRoot, "contracts", "design-set.md"), "utf8");
  const section = /## Check failures\n([^]*?)\n## /.exec(text)[1];
  for (const line of [
    "- a staging folder with no `spec.md`",
    "- a `spec.md` that starts with a BOM",
    "- a `Status:` line that does not read `Status: approved <YYYY-MM-DD>`",
    "- headings present but out of order",
    "- an `Affordances` section with no table, no separator row or no `Control` column",
    "- a `Control` cell that is neither one backticked name nor a `custom:` form",
    "- a screen named in backticks in a `parked, needs input:` row that has a file",
  ]) {
    assert.ok(section.includes(line), line);
  }
  assert.equal(fs.readFileSync(path.join(PLUGIN, "contracts", "design-set.md"), "utf8"), text);
});

test("check reads a staged set from a temp folder with no git repository around it", () => {
  const dir = temp("check-nogit-");
  const out = spawnSync(process.execPath, [SCRIPT, "check", "none"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(out.status, 0);
  assert.equal(out.stdout, "");
  assert.doesNotMatch(out.stderr, RULE_LINE);
});
