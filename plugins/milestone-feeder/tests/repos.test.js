"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "repos.js");
const SCRIPTS = path.join(__dirname, "..", "scripts");
const USAGE = '{"error":"usage: repos <brief file> --home <owner>/<name>"}\n';
const CARD = "https://trello.com/c/AbC123/launch-plan";

const temp = tempPool();

function run(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  assert.equal(res.stderr, "", "nothing goes to stderr");
  return res;
}

function brief(text) {
  const file = path.join(temp("repos-"), "brief.md");
  fs.writeFileSync(file, text);
  return file;
}

function repos(text, home = "acme/app") {
  return run([brief(text), "--home", home]);
}

const section = (...lines) => `# A brief\n\nThe goal.\n\n## Repos\n${lines.join("\n")}\n`;
const stop = (message) => `${JSON.stringify({ stop: message })}\n`;

function assertStop(res, message) {
  assert.equal(res.status, 1);
  assert.equal(res.stdout, stop(message));
}

test("a brief whose last section is Repos prints its repos in listed order, the home repo and the planning card", () => {
  const res = repos(section("- acme/app", "- acme/api", `Planning card: ${CARD}`));
  assert.equal(res.status, 0);
  assert.equal(
    res.stdout,
    `{"repos":["acme/app","acme/api"],"home":"acme/app","planningCard":"${CARD}"}\n`,
  );
});

test("--home=<owner>/<name> and a home repo that is not first read the same as --home <owner>/<name>", () => {
  const file = brief(section("- acme/api", "- acme/app"));
  const spaced = run([file, "--home", "acme/app"]);
  const joined = run(["--home=acme/app", file]);
  assert.equal(spaced.status, 0);
  assert.equal(spaced.stdout, '{"repos":["acme/api","acme/app"],"home":"acme/app","planningCard":null}\n');
  assert.deepEqual([joined.status, joined.stdout], [spaced.status, spaced.stdout]);
});

test("owners with digits and hyphens and names with dots, underscores and hyphens are listed", () => {
  const res = repos(section("- acme-1/web.app", "- acme-1/api_v2", "- acme-1/a-b"), "acme-1/web.app");
  assert.equal(res.status, 0);
  assert.equal(
    res.stdout,
    '{"repos":["acme-1/web.app","acme-1/api_v2","acme-1/a-b"],"home":"acme-1/web.app","planningCard":null}\n',
  );
});

test("a section with no Planning card line prints planningCard null", () => {
  const res = repos(section("- acme/app"));
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '{"repos":["acme/app"],"home":"acme/app","planningCard":null}\n');
});

test("blank lines and trailing whitespace in the section are not a difference", () => {
  const res = repos(`# B\n\n## Repos  \n\n- acme/app \t\n\n- acme/api\n\nPlanning card: ${CARD}  \n\n`);
  assert.equal(res.status, 0);
  assert.equal(
    res.stdout,
    `{"repos":["acme/app","acme/api"],"home":"acme/app","planningCard":"${CARD}"}\n`,
  );
});

test("a brief with no Repos section prints {\"repos\":[]} and exits 0", () => {
  const res = repos("# A brief\n\n## Goal\n\nText.\n");
  assert.deepEqual([res.status, res.stdout], [0, '{"repos":[]}\n']);
});

test("a Repos section that is not the last section prints {\"repos\":[]}", () => {
  const res = repos("# A brief\n\n## Repos\n- acme/app\n\n## Notes\n\nText.\n");
  assert.deepEqual([res.status, res.stdout], [0, '{"repos":[]}\n']);
});

test("a Repos heading inside a code fence is not a section", () => {
  for (const fence of ["```", "~~~~"]) {
    const res = repos(`# A brief\n\n## Goal\n\n${fence}\n## Repos\n- other/x\n${fence}\n`);
    assert.deepEqual([res.status, res.stdout], [0, '{"repos":[]}\n'], fence);
  }
});

test("a heading inside a fence after Repos does not end the section, so its lines are checked", () => {
  const res = repos("# B\n\n## Repos\n- acme/app\n```\n## Notes\n```\n");
  assertStop(res, "Repos section line is not valid: ```");
});

test("a heading that only starts with Repos is not the Repos section", () => {
  const res = repos("# B\n\n## Repositories\n- other/x\n");
  assert.deepEqual([res.status, res.stdout], [0, '{"repos":[]}\n']);
});

test("a listed repo with another owner stops, naming the first such repo in listed order", () => {
  const res = repos(section("- acme/app", "- other/x", "- third/y"));
  assertStop(res, "other/x has another owner, so GitHub cannot link its issues to the parent.");
});

test("owners compare byte for byte", () => {
  const res = repos(section("- acme/app", "- ACME/api"));
  assertStop(res, "ACME/api has another owner, so GitHub cannot link its issues to the parent.");
});

test("a Planning card URL that CARD_URL rejects stops with the URL", () => {
  for (const url of [
    "http://trello.com/c/AbC123",
    "https://trello.com/b/AbC123",
    "https://trello.com/c/AbC123?x=1",
    "https://trello.com/c/AbC123/a b",
    "https://example.com/c/AbC123",
  ]) {
    const res = repos(section("- acme/app", `Planning card: ${url}`));
    assertStop(res, `Planning card is not a Trello card URL: ${url}`);
  }
});

test("a Planning card URL that CARD_URL accepts is printed, with or without a name segment", () => {
  for (const url of ["https://trello.com/c/AbC123", "https://trello.com/c/AbC123/launch-plan"]) {
    const res = repos(section("- acme/app", `Planning card: ${url}`));
    assert.equal(res.status, 0, url);
    assert.equal(JSON.parse(res.stdout).planningCard, url);
  }
});

test("a section that does not list the home repo stops", () => {
  const res = repos(section("- acme/api"));
  assertStop(res, "acme/app is the home repo and is not listed in the Repos section.");
});

test("an empty section stops with the home repo not listed", () => {
  for (const text of ["# B\n\n## Repos\n", "# B\n\n## Repos", "# B\n\n## Repos\n\n  \n\n"]) {
    const res = repos(text);
    assertStop(res, "acme/app is the home repo and is not listed in the Repos section.");
  }
});

test("a section with only a Planning card line stops with the home repo not listed", () => {
  const res = repos(section(`Planning card: ${CARD}`));
  assertStop(res, "acme/app is the home repo and is not listed in the Repos section.");
});

test("a line that is not a valid repo line stops with the line", () => {
  const lines = [
    "acme/app",
    "* acme/app",
    "-acme/app",
    "-  acme/app",
    "  - acme/api",
    "- acme",
    "- acme/",
    "- /api",
    "- acme/api/x",
    "- -acme/api",
    "- ac me/api",
    "- acme/ap i",
    "- acme/api extra",
    "- acme/.",
    "- acme/..",
    "- acme/é",
    "- ac_me/api",
    "Notes about the repos",
    "### Subheading",
    "Planning card:",
    "planning card: https://trello.com/c/AbC123",
  ];
  for (const line of lines) {
    const res = repos(section("- acme/app", line));
    assertStop(res, `Repos section line is not valid: ${line.trimEnd()}`);
  }
});

test("a repo line after the Planning card line stops with that line", () => {
  const res = repos(section("- acme/app", `Planning card: ${CARD}`, "- acme/api"));
  assertStop(res, "Repos section line is not valid: - acme/api");
});

test("a second Planning card line stops with that line", () => {
  const second = "Planning card: https://trello.com/c/Zz9";
  const res = repos(section("- acme/app", `Planning card: ${CARD}`, second));
  assertStop(res, `Repos section line is not valid: ${second}`);
});

test("a repo listed twice stops", () => {
  const res = repos(section("- acme/app", "- acme/api", "- acme/api"));
  assertStop(res, "acme/api is listed twice in the Repos section.");
});

test("one stop is printed, the first that applies: a bad or repeated line, home not listed, owner, card", () => {
  assertStop(
    repos(section("- other/x", "bad line", "- other/x")),
    "Repos section line is not valid: bad line",
  );
  assertStop(
    repos(section("- other/x", "- other/x", "bad line")),
    "other/x is listed twice in the Repos section.",
  );
  assertStop(
    repos(section("- other/x", "Planning card: nope")),
    "acme/app is the home repo and is not listed in the Repos section.",
  );
  assertStop(
    repos(section("- acme/app", "- other/x", "Planning card: nope")),
    "other/x has another owner, so GitHub cannot link its issues to the parent.",
  );
});

test("a control character in a line is not echoed raw", () => {
  const res = repos(section("- acme/app", "bad line"));
  assertStop(res, "Repos section line is not valid: bad line");
});

test("a brief file that cannot be read exits 2 with the file named", () => {
  const dir = temp("repos-");
  const missing = path.join(dir, "missing.md");
  for (const file of [missing, dir]) {
    const res = run([file, "--home", "acme/app"]);
    assert.equal(res.status, 2);
    assert.equal(res.stdout, `${JSON.stringify({ error: `repos: cannot read ${file}` })}\n`);
  }
});

test("a missing, malformed or repeated --home and any other argument shape exit 2 with the usage line", () => {
  const file = brief(section("- acme/app"));
  const shapes = [
    [],
    [file],
    ["--home", "acme/app"],
    [file, "--home"],
    [file, "--home", "acme"],
    [file, "--home", "acme/app/x"],
    [file, "--home", "-acme/app"],
    [file, "--home", "acme/.."],
    [file, "--home", "acme/."],
    [file, "--home", "acme/ap p"],
    [file, "--home", ""],
    [file, "--home", "--other"],
    [file, "--home=acme"],
    [file, "--home", "acme/app", "--home", "acme/app"],
    [file, "--home", "acme/app", "extra"],
    [file, "--home", "acme/app", "--other"],
    [file, "--other", "x", "--home", "acme/app"],
  ];
  for (const args of shapes) {
    const res = run(args);
    assert.equal(res.status, 2, JSON.stringify(args));
    assert.equal(res.stdout, USAGE, JSON.stringify(args));
  }
});

test("a BOM or CRLF line endings give the same output as LF", () => {
  const cases = [
    section("- acme/app", "- acme/api", `Planning card: ${CARD}`),
    section("- acme/app", "bad line"),
    "# A brief\n\n## Repos\n- acme/app\n\n## Notes\n",
    "# A brief\n\n## Goal\n",
  ];
  for (const text of cases) {
    const plain = repos(text);
    const bom = repos(`﻿${text}`);
    const crlf = repos(text.replace(/\n/g, "\r\n"));
    const both = repos(`﻿${text.replace(/\n/g, "\r\n")}`);
    for (const res of [bom, crlf, both]) {
      assert.deepEqual([res.status, res.stdout], [plain.status, plain.stdout]);
    }
  }
});

test("CARD_URL is exported by lib/text.js and deploy.js holds no definition of its own", () => {
  const { CARD_URL } = require("../scripts/lib/text.js");
  assert.ok(CARD_URL instanceof RegExp);
  assert.ok(CARD_URL.test("https://trello.com/c/AbC123/launch-plan"));
  assert.ok(!CARD_URL.test("https://trello.com/c/AbC123?x=1"));
  const deploy = fs.readFileSync(path.join(SCRIPTS, "deploy.js"), "utf8");
  assert.doesNotMatch(deploy, /\bCARD_URL\s*=/);
  assert.match(deploy, /const \{[^}]*\bCARD_URL\b[^}]*\} = require\("\.\/lib\/text\.js"\);/);
  const text = fs.readFileSync(path.join(SCRIPTS, "lib", "text.js"), "utf8");
  assert.equal(text.match(/\bCARD_URL\s*=/g).length, 1);
});

test("repos.js requires only node: modules and files under scripts/lib", () => {
  const source = fs.readFileSync(SCRIPT, "utf8");
  const required = [...source.matchAll(/require\(\s*(["'`])([^"'`]+)\1\s*\)/g)].map((m) => m[2]);
  assert.ok(required.length > 0);
  for (const name of required) {
    if (name.startsWith("node:")) {
      assert.doesNotMatch(name, /child_process/, "repos.js runs no gh or git command");
      continue;
    }
    const resolved = path.resolve(SCRIPTS, name);
    assert.ok(resolved.startsWith(path.join(SCRIPTS, "lib") + path.sep), name);
  }
});
