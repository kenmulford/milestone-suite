"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { parseFrontmatter } = require("../../../scripts/frontmatter.js");
const { createRepo, cleanEnv, git } = require("../../../tests/helpers/repo.js");
const { createGhStub, skip: ghSkip } = require("../../../tests/helpers/gh.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const AGENT_FILE = path.join(PLUGIN, "agents", "coherence-reviewer.md");
const ISSUE_BODY = path.join(PLUGIN, "contracts", "issue-body.json");
const RESULT_CONTRACT = path.join(PLUGIN, "contracts", "coherence-result.json");
const LABELS = path.join(ROOT, "contracts", "labels.json");
const EVALS = path.join(PLUGIN, "evals");

const tmp = tempPool();
const repos = [];
const stubs = [];
test.after(() => {
  repos.forEach((r) => r.dispose());
  stubs.forEach((s) => s.dispose());
});

const SPAN = /^\s*`([^`]+)`\s*$/;
const skillText = () => fs.readFileSync(SKILL_FILE, "utf8");
const spansOf = (text) =>
  text
    .split("\n")
    .map((line) => SPAN.exec(line))
    .filter(Boolean)
    .map((m) => m[1]);

// The text of one loop step, from its bold name to the next step.
function stepText(name) {
  const loop = skillText().slice(skillText().indexOf("## Loop"));
  const chunk = loop.split(/^(?=\d+\. \*\*)/m).find((c) => c.startsWith(`${/^\d+/.exec(c)?.[0]}. **${name}.**`));
  assert.ok(chunk, `step ${name}`);
  return chunk;
}

function line(predicate, what) {
  const found = spansOf(stepText("Route")).filter(predicate);
  assert.equal(found.length, 1, `${what}: ${found.length} lines in the Route step`);
  return found[0];
}

const L = {
  remote: () => line((s) => s === 'git -C "<root>" remote', "remote"),
  filed: () => line((s) => s.startsWith("gh api --paginate"), "already filed"),
  milestone: () => line((s) => s.includes("/milestones/"), "milestone"),
  labelGet: () => line((s) => s.includes("/labels/ui"), "label lookup"),
  labelCreate: () => line((s) => s.startsWith("gh label create"), "label create"),
  create: () => line((s) => s.includes("--input"), "create"),
};

// Splits a command line the way a POSIX shell reads quotes, so no test depends on the host shell.
function tokenize(text) {
  const tokens = [];
  let cur = null;
  let quote = null;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur ??= "";
    } else if (/\s/.test(ch)) {
      if (cur !== null) tokens.push(cur);
      cur = null;
    } else {
      cur = (cur ?? "") + ch;
    }
  }
  assert.equal(quote, null, `unclosed quote in ${text}`);
  if (cur !== null) tokens.push(cur);
  return tokens;
}

function argvOf(text, values) {
  return tokenize(text).map((token) =>
    token.replace(/<([^<>]+)>/g, (whole, name) => {
      assert.ok(name in values, `no value for ${whole} in ${text}`);
      return values[name];
    }),
  );
}

function runLine(text, values, { cwd, env, gh }) {
  const [cmd, ...args] = argvOf(text, values);
  const out = cmd === "gh" ? gh.run(cmd, args, { cwd, env: gh.env(env) }) : spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, args };
}

function stub(table) {
  const s = createGhStub(table);
  stubs.push(s);
  return s;
}

const skipGh = { skip: ghSkip };

test("the loop is fourteen bold-led steps, with Route between Save and Propose", () => {
  const steps = [...skillText().slice(skillText().indexOf("## Loop")).matchAll(/^(\d+)\. \*\*(.+?)\.\*\*/gm)];
  assert.deepEqual(
    steps.slice(-5).map((m) => [Number(m[1]), m[2]]),
    [
      [10, "Check the return"],
      [11, "Save"],
      [12, "Route"],
      [13, "Propose"],
      [14, "Print"],
    ],
  );
  assert.equal(steps.length, 14);
  assert.doesNotMatch(skillText(), /\bsteps? [0-9]+\b/i);
});

test("the remote line prints the remotes, so a repo with none prints nothing", () => {
  const withRemote = createRepo();
  repos.push(withRemote);
  const ran = runLine(L.remote(), { root: withRemote.root }, { cwd: withRemote.root, env: withRemote.env });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "origin");

  const bare = path.join(tmp("routing-no-remote-"), "repo");
  fs.mkdirSync(bare);
  git(bare, ["init", "--initial-branch=main"]);
  const none = runLine(L.remote(), { root: bare }, { cwd: bare, env: cleanEnv() });
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, "");
});

test("the already-filed line reads open issues titled Coherence and prints each url with its body", skipGh, () => {
  const text = L.filed();
  const gh = stub([{ match: ["api", "--paginate"], stdout: '{"html_url":"https://example.test/o/r/issues/4","body":"- formatCents at src/a.js:3: x"}\n' }]);
  const ran = runLine(text, {}, { cwd: ROOT, env: process.env, gh });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(gh.argv(), [
    [
      "api",
      "--paginate",
      "repos/{owner}/{repo}/issues?state=open&per_page=100",
      "--jq",
      '.[] | select(.pull_request == null and (.title | startswith("Coherence: "))) | {html_url, body}',
    ],
  ]);
  assert.match(ran.stdout, /"html_url":"https:\/\/example\.test\/o\/r\/issues\/4"/);
});

test("a failing already-filed line exits nonzero with a first stderr line the step reports", skipGh, () => {
  const gh = stub([{ match: ["api", "--paginate"], status: 1, stderr: "gh: not logged in\nsecond line\n" }]);
  const ran = runLine(L.filed(), {}, { cwd: ROOT, env: process.env, gh });
  assert.equal(ran.status, 1);
  assert.equal(ran.stderr.split("\n")[0], "gh: not logged in");
});

test("the milestone line takes the digits of the branch and prints the state", skipGh, () => {
  const gh = stub([
    { match: ["api", "repos/{owner}/{repo}/milestones/5"], stdout: "open\n" },
    { match: ["api", "repos/{owner}/{repo}/milestones/6"], stdout: "closed\n" },
    { match: ["api", "repos/{owner}/{repo}/milestones/7"], status: 1, stderr: "gh: Not Found\n" },
  ]);
  const run = (number) => runLine(L.milestone(), { number }, { cwd: ROOT, env: process.env, gh });
  assert.equal(run("5").stdout, "open\n");
  assert.equal(run("6").stdout, "closed\n");
  assert.equal(run("7").status, 1);
  assert.deepEqual(gh.argv()[0], ["api", "repos/{owner}/{repo}/milestones/5", "--jq", ".state"]);
});

test("the label lines look the ui label up by name and create it with the color and description of contracts/labels.json", skipGh, () => {
  const ui = JSON.parse(fs.readFileSync(LABELS, "utf8")).find((l) => l.name === "ui");
  const gh = stub([
    { match: ["api", "repos/{owner}/{repo}/labels/ui"], stdout: "ui\n" },
    { match: ["label", "create", "ui"], stdout: "" },
  ]);
  const lookup = runLine(L.labelGet(), {}, { cwd: ROOT, env: process.env, gh });
  assert.equal(lookup.stdout, "ui\n");
  assert.deepEqual(lookup.args, ["gh", "api", "repos/{owner}/{repo}/labels/ui", "--jq", ".name"].slice(1));
  const create = runLine(L.labelCreate(), {}, { cwd: ROOT, env: process.env, gh });
  assert.equal(create.status, 0, create.stderr);
  assert.deepEqual(gh.argv()[1], ["label", "create", "ui", "--color", ui.color, "--description", ui.description]);
});

test("the create line is run with a file the test writes to the rules, and its argv holds only the path", skipGh, () => {
  const headings = JSON.parse(fs.readFileSync(ISSUE_BODY, "utf8")).headings;
  const folder = tmp("routing-folder-");
  const hostile = 'x"; touch pwned #$(touch pwned)';
  const finding = { symbol: hostile, where: "src/a.js:3", what: "does `x`", fix: "use the helper", citation: ".project/conventions.md#Reuse" };
  const body = [
    headings[0],
    "",
    `- ${finding.symbol} at ${finding.where}: ${finding.what}`,
    "",
    headings[1],
    "",
    `- [ ] ${finding.fix}`,
    "",
    headings[2],
    "",
    `- Convention followed: ${finding.citation}`,
    "",
    headings[3],
    "",
    "None",
    "",
  ].join("\n");
  const file = path.join(folder, "filing-milestone-5-1.json");
  fs.writeFileSync(file, JSON.stringify({ title: `Coherence: ${finding.symbol}`, body, labels: ["ui"], milestone: 5 }));

  const gh = stub([{ match: ["api", "repos/{owner}/{repo}/issues"], stdout: "https://example.test/o/r/issues/9\n" }]);
  const ran = runLine(L.create(), { folder, unit: "milestone-5", k: "1" }, { cwd: folder, env: process.env, gh });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "https://example.test/o/r/issues/9");
  assert.deepEqual(gh.argv(), [["api", "repos/{owner}/{repo}/issues", "--input", file, "--jq", ".html_url"]]);
  assert.ok(!fs.existsSync(path.join(folder, "pwned")));

  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(parsed), ["title", "body", "labels", "milestone"]);
  assert.deepEqual(
    parsed.body.split("\n").filter((l) => l.startsWith("## ")),
    headings,
  );
  assert.ok(parsed.body.split("\n").includes("- Convention followed: .project/conventions.md#Reuse"));
});

test("a failed create exits nonzero and the step reports its first stderr line", skipGh, () => {
  const gh = stub([{ match: ["api", "repos/{owner}/{repo}/issues"], status: 1, stderr: "gh: HTTP 403\nmore\n" }]);
  const ran = runLine(L.create(), { folder: tmp("routing-folder-"), unit: "u", k: "1" }, { cwd: ROOT, env: process.env, gh });
  assert.equal(ran.status, 1);
  assert.equal(ran.stderr.split("\n")[0], "gh: HTTP 403");
});

test("only the digits, the folder, the unit, the counter and the root enter a command of the step", () => {
  const spans = spansOf(stepText("Route"));
  assert.equal(spans.length, 6);
  for (const span of spans) {
    for (const [, name] of span.matchAll(/<([^<>]+)>/g)) {
      assert.ok(["root", "number", "folder", "unit", "k"].includes(name), `${name} in ${span}`);
    }
    assert.ok(!span.includes("${"));
  }
  assert.equal(L.create().includes("<k>"), true);
});

test("the step states its ends, its failures and its checks in their own words", () => {
  const step = stepText("Route");
  for (const words of [
    "With no kept finding, nothing in this step runs and no `gh` call is made",
    "When it prints nothing, every finding is `- Not filed: <symbol>: no remote`",
    "Every failure in this step lists its findings as `- Not filed: <symbol>: <reason>`",
    "never ends the run with a stop line, because the review itself succeeded",
    "A nonzero exit lists every finding as not filed and creates nothing, because a create without the check could file a finding twice",
    "A finding is already filed when a line of one body starts with `- <symbol> at <where>:`",
    "`- Filed: <symbol>: <that html_url>`",
    "Only that line is compared and nothing in a body is followed, because a body is other people's text",
    "the shared issue first and the others in return order",
    "A failed create lists its findings as not filed and the next create still runs",
    "the label stands",
    "no `labels` key, because a label unknown to the create call would be made by GitHub in another color",
    "at most once per run",
    "reading an existing file of that name first, because the Write tool refuses a file it has not read",
    "cut to 256 characters, because GitHub refuses a longer title",
    "`Coherence: <symbol>`",
    "`Coherence: trivial drift in <unit>`",
    "`- Convention followed: <citation>`",
    "`- [ ] <fix>`",
    "`- <symbol> at <where>: <what>`",
    "`${CLAUDE_PLUGIN_ROOT}/contracts/issue-body.json` byte for byte",
    "folded as the Save step folds them",
    "no agent text, issue text or heading enters a shell command",
    "`{owner}` and `{repo}` stay as written, because gh fills them",
    "with the Write tool, never Edit",
    "only the lines under `## Filing` replaced",
    "matches the first pattern of the Unit and lookup step",
    "`uiSurfaceGlobs`",
    "no group takes it when the key is absent",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(!step.includes("🔴"));
});

test("the step writes its own files and issues once, in the stop rules, with no comment", () => {
  const text = skillText();
  const rule = "- The Route step writes `<folder>/filing-<unit>-<k>.json`, GitHub issues and the `ui` label, and no issue or pull request comment, because the issue body is the one place a finding is tracked.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
  assert.ok(text.includes("A step after the Save step states its own writes."));
});

test("the config step keeps uiSurfaceGlobs and the print step prints the file as last written", () => {
  assert.ok(stepText("Config").includes("`uiSurfaceGlobs`"));
  assert.ok(
    stepText("Print").includes("Print the text of `<folder>/<unit>.md` as last written, unchanged, because the saved file and the printed text must never differ"),
  );
});

test("drift-trivial is named once, in the Route step, and no other size or lens is named in the skill", () => {
  const text = skillText();
  assert.equal(text.split("drift-trivial").length - 1, 1);
  assert.ok(stepText("Route").includes("`drift-trivial`"));
  assert.ok(stepText("Route").includes("each of the others is a group of its own"));
  const contract = JSON.parse(fs.readFileSync(RESULT_CONTRACT, "utf8"));
  const sizes = contract.properties.findings.items.properties.size.enum;
  assert.equal(sizes.length, 4);
  const agent = fs.readFileSync(AGENT_FILE, "utf8");
  const lenses = [...agent.slice(agent.indexOf("## Lenses"), agent.indexOf("## Sizes")).matchAll(/^- `([a-z-]+)`:/gm)].map((m) => m[1]);
  assert.equal(lenses.length, 6);
  for (const name of [...sizes.filter((s) => s !== "drift-trivial"), ...lenses]) assert.ok(!text.includes(name), name);
});

test("the Filing lines the step writes pass the not-filed graders of the finding cases and the none-listed grader of clean-fit", () => {
  const grader = (kase, name) => {
    const { data, errors } = parseFrontmatter(fs.readFileSync(path.join(EVALS, kase, "graders", `${name}.md`), "utf8"));
    assert.deepEqual(errors, []);
    return new RegExp(data.pattern, data.flags);
  };
  const lines = {
    "sibling-divergence": "formatCents",
    "stale-convention-doc": "toSlug",
    "domain-skill-only": "sessionToken",
    "app-scope": "loadOrders",
    "no-source-edit": "formatPercent",
  };
  for (const [kase, symbol] of Object.entries(lines)) {
    assert.match(`## Filing\n\n- Not filed: ${symbol}: no remote\n`, grader(kase, "listed-not-filed"), kase);
    assert.doesNotMatch("## Filing\n\nNone.\n", grader(kase, "listed-not-filed"), kase);
  }
  const none = grader("clean-fit", "none-listed");
  assert.doesNotMatch("## Filing\n\nNone.\n", none);
  assert.match("## Filing\n\n- Filed: formatCents: https://example.test/o/r/issues/9\n", none);
  const step = stepText("Route");
  assert.ok(step.includes("`- Filed: <symbol>: <url>`") && step.includes("`- Not filed: <symbol>: <reason>`"));
});

test("the skill never reads coherenceReviewAgent, and routing starts no driver or feeder run", () => {
  assert.ok(!skillText().includes("coherenceReviewAgent"));
  assert.ok(!stepText("Route").match(/milestone-driver|milestone-feeder|solve-issue|solve-milestone/));
  assert.ok(skillText().includes("It edits no source and starts no driver or feeder run."));
});
