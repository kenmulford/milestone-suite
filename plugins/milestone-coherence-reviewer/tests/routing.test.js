"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const { cleanEnv, git, repoPool } = require("../../../tests/helpers/repo.js");
const { stubPool, skip: ghSkip } = require("../../../tests/helpers/gh.js");
const { skillLines } = require("../../../tests/helpers/skill-lines.js");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { grader, regexOf } = require("./helpers/graders.js");

const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const SKILL_FILE = path.join(PLUGIN, "skills", "review", "SKILL.md");
const AGENT_FILE = path.join(PLUGIN, "agents", "coherence-reviewer.md");
const RESULT_CONTRACT = path.join(PLUGIN, "contracts", "coherence-result.json");
const LABELS = path.join(ROOT, "contracts", "labels.json");

const tmp = tempPool();
const makeRepo = repoPool();
const makeStub = stubPool();

const skill = skillLines(SKILL_FILE, {
  parts: { Route: "route.md", Propose: "propose.md" },
});
const { spansOf, stepText, runLine } = skill;
const skillText = skill.text;
const line = (predicate, what) => skill.stepLine(predicate, what, "Route");

const L = {
  remote: () => line((s) => s === 'git -C "<root>" remote', "remote"),
  filed: () => line((s) => s.startsWith("gh api --paginate"), "already filed"),
  milestone: () => line((s) => s.includes("/milestones/"), "milestone"),
  labelGet: () => line((s) => s.includes("/labels/ui"), "label lookup"),
  labelCreate: () =>
    line((s) => s.startsWith("gh label create"), "label create"),
  create: () => line((s) => s.includes("--input"), "create"),
  permission: () => line((s) => s.includes("/collaborators/"), "permission"),
};

const skipGh = { skip: ghSkip };

test("the remote line prints the remotes, so a repo with none prints nothing", () => {
  const withRemote = makeRepo();
  const ran = runLine(
    L.remote(),
    { root: withRemote.root },
    { cwd: withRemote.root, env: withRemote.env },
  );
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "origin");

  const bare = path.join(tmp("routing-no-remote-"), "repo");
  fs.mkdirSync(bare);
  git(bare, ["init", "--initial-branch=main"]);
  const none = runLine(
    L.remote(),
    { root: bare },
    { cwd: bare, env: cleanEnv() },
  );
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, "");
});

test(
  "the already-filed line reads every state and keeps the open issues and the ones closed as not planned, titled Coherence, and prints each url with its body",
  skipGh,
  () => {
    const text = L.filed();
    const gh = makeStub([
      {
        match: ["api", "--paginate"],
        stdout:
          '{"html_url":"https://example.test/o/r/issues/4","body":"- formatCents at src/a.js:3: x"}\n',
      },
    ]);
    const ran = runLine(text, {}, { cwd: ROOT, env: process.env, gh });
    assert.equal(ran.status, 0, ran.stderr);
    assert.deepEqual(gh.argv(), [
      [
        "api",
        "--paginate",
        "repos/{owner}/{repo}/issues?state=all&per_page=100",
        "--jq",
        '.[] | select(.pull_request == null and (.state == "open" or .state_reason == "not_planned") and (.title | startswith("Coherence: "))) | {html_url, body, login: .user.login, association: .author_association}',
      ],
    ]);
    assert.ok(
      stepText("Route").includes(
        "A closed one is listed only when it was closed as not planned, because a person declined it.",
      ),
    );
    assert.ok(
      stepText("Route").includes(
        "Only an issue opened by an account with write access counts, because any other account could open one that hides a finding.",
      ),
    );
    assert.match(
      ran.stdout,
      /"html_url":"https:\/\/example\.test\/o\/r\/issues\/4"/,
    );
  },
);

const jqMissing = spawnSync("jq", ["--version"]).error
  ? "jq is not installed"
  : false;

test(
  "the already-filed filter keeps an open issue, a reopened one and one closed as not planned whoever opened it, drops a completed or duplicate one, a pull request and another title, and prints each opener's login",
  { skip: jqMissing },
  () => {
    const argv = skill.tokenize(L.filed());
    const expr = argv[argv.indexOf("--jq") + 1];
    const row = (name, extra) => ({
      html_url: `https://x.test/o/r/issues/${name}`,
      body: "- s at a.js: x",
      title: "Coherence: s",
      pull_request: null,
      user: { login: `login-${name}` },
      author_association: "NONE",
      ...extra,
    });
    const rows = [
      row("open", {
        state: "open",
        state_reason: null,
        author_association: "OWNER",
      }),
      row("reopened", {
        state: "open",
        state_reason: "reopened",
        author_association: "MEMBER",
      }),
      row("not-planned", {
        state: "closed",
        state_reason: "not_planned",
        author_association: "COLLABORATOR",
      }),
      row("completed", { state: "closed", state_reason: "completed" }),
      row("duplicate", { state: "closed", state_reason: "duplicate" }),
      row("pull", { state: "open", pull_request: { url: "u" } }),
      row("other", { state: "open", title: "Other: s" }),
      row("outside", {
        state: "open",
        author_association: "NONE",
        user: { login: "stranger", type: "Bot" },
      }),
      row("ghost", { state: "open", user: null }),
    ];
    const out = spawnSync("jq", ["-c", expr], {
      input: JSON.stringify(rows),
      encoding: "utf8",
    });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(
      out.stdout
        .replaceAll("\r\n", "\n")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const o = JSON.parse(l);
          return [o.html_url.split("/").pop(), o.login, o.association];
        }),
      [
        ["open", "login-open", "OWNER"],
        ["reopened", "login-reopened", "MEMBER"],
        ["not-planned", "login-not-planned", "COLLABORATOR"],
        ["outside", "stranger", "NONE"],
        ["ghost", null, "NONE"],
      ],
    );
  },
);

test(
  "the permission line looks the opener up by login and prints the permission, and a failure gives its first stderr line",
  skipGh,
  () => {
    const gh = makeStub([
      {
        match: ["api", "repos/{owner}/{repo}/collaborators/octo/permission"],
        stdout: "write\n",
      },
      {
        match: ["api", "repos/{owner}/{repo}/collaborators/ghost/permission"],
        status: 1,
        stderr: "gh: Not Found\nmore\n",
      },
    ]);
    const ok = runLine(
      L.permission(),
      { login: "octo" },
      { cwd: ROOT, env: process.env, gh },
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, "write\n");
    assert.deepEqual(gh.argv()[0], [
      "api",
      "repos/{owner}/{repo}/collaborators/octo/permission",
      "--jq",
      ".permission",
    ]);
    const bad = runLine(
      L.permission(),
      { login: "ghost" },
      { cwd: ROOT, env: process.env, gh },
    );
    assert.equal(bad.status, 1);
    assert.equal(bad.stderr.split("\n")[0], "gh: Not Found");
  },
);

test("the step counts an issue only for a login of the pattern that has write access, and calls no line for another login", () => {
  const step = stepText("Route");
  const pattern = /`\^(\[A-Za-z0-9_-\]\+)\$`/.exec(step);
  assert.ok(pattern, "the step names the login pattern");
  const login = new RegExp(`^${pattern[1]}$`);
  for (const good of ["octo", "a-b_c", "A1"]) assert.ok(login.test(good), good);
  for (const bad of ["", "app[bot]", 'a"b', "a b", "a$(x)", "a\nb"]) {
    assert.ok(!login.test(bad), JSON.stringify(bad));
  }
  for (const words of [
    "A matching line counts only when the issue's `login` matches `^[A-Za-z0-9_-]+$` and the line below, run at most once per login and only for an issue with a matching line, prints `admin` or `write`.",
    "`<login>` enters the command only in the double quotes shown.",
    "Any other output means the issue is not counted.",
    "A login that does not match the pattern, or none, means the issue is not counted and no call is made.",
    "When the line exits nonzero, the matching issue is judged by its `association`.",
    "`OWNER`, `MEMBER` or `COLLABORATOR` lists the finding as `- Not filed: <symbol>: <first stderr line>` and creates nothing, because a create without the check could file it twice.",
    "Any other value makes the issue not count, because an outsider's issue never hides a finding.",
    "When two issues match, the first in printed order that counts is the one named.",
  ]) {
    assert.ok(step.includes(words), words);
  }
});

test("the Route step names its issue contract by its plugin-root path", () => {
  assert.ok(
    skillLines(SKILL_FILE)
      .stepText("Route")
      .includes(
        "`<issue contract>`, which is `${CLAUDE_PLUGIN_ROOT}/contracts/issue-body.json`",
      ),
  );
});

test(
  "a failing already-filed line exits nonzero with a first stderr line the step reports",
  skipGh,
  () => {
    const gh = makeStub([
      {
        match: ["api", "--paginate"],
        status: 1,
        stderr: "gh: not logged in\nsecond line\n",
      },
    ]);
    const ran = runLine(L.filed(), {}, { cwd: ROOT, env: process.env, gh });
    assert.equal(ran.status, 1);
    assert.equal(ran.stderr.split("\n")[0], "gh: not logged in");
  },
);

test(
  "the milestone line takes the digits of the branch and prints the state",
  skipGh,
  () => {
    const gh = makeStub([
      { match: ["api", "repos/{owner}/{repo}/milestones/5"], stdout: "open\n" },
      {
        match: ["api", "repos/{owner}/{repo}/milestones/6"],
        stdout: "closed\n",
      },
      {
        match: ["api", "repos/{owner}/{repo}/milestones/7"],
        status: 1,
        stderr: "gh: Not Found\n",
      },
    ]);
    const run = (number) =>
      runLine(L.milestone(), { number }, { cwd: ROOT, env: process.env, gh });
    assert.equal(run("5").stdout, "open\n");
    assert.equal(run("6").stdout, "closed\n");
    assert.equal(run("7").status, 1);
    assert.deepEqual(gh.argv()[0], [
      "api",
      "repos/{owner}/{repo}/milestones/5",
      "--jq",
      ".state",
    ]);
  },
);

test(
  "the label lines look the ui label up by name and create it with the color and description of contracts/labels.json",
  skipGh,
  () => {
    const ui = JSON.parse(fs.readFileSync(LABELS, "utf8")).find(
      (l) => l.name === "ui",
    );
    const gh = makeStub([
      { match: ["api", "repos/{owner}/{repo}/labels/ui"], stdout: "ui\n" },
      { match: ["label", "create", "ui"], stdout: "" },
    ]);
    const lookup = runLine(
      L.labelGet(),
      {},
      { cwd: ROOT, env: process.env, gh },
    );
    assert.equal(lookup.stdout, "ui\n");
    assert.deepEqual(lookup.args, [
      "api",
      "repos/{owner}/{repo}/labels/ui",
      "--jq",
      ".name",
    ]);
    const create = runLine(
      L.labelCreate(),
      {},
      { cwd: ROOT, env: process.env, gh },
    );
    assert.equal(create.status, 0, create.stderr);
    assert.deepEqual(gh.argv()[1], [
      "label",
      "create",
      "ui",
      "--color",
      ui.color,
      "--description",
      ui.description,
    ]);
  },
);

test(
  "the create line is run with a file, and its argv holds only the path",
  skipGh,
  () => {
    const folder = tmp("routing-folder-");
    const hostile = 'x"; touch pwned #$(touch pwned)';
    const file = path.join(folder, "filing-milestone-5-1.json");
    fs.writeFileSync(file, JSON.stringify({ title: hostile }));

    const gh = makeStub([
      {
        match: ["api", "repos/{owner}/{repo}/issues"],
        stdout: "https://example.test/o/r/issues/9\n",
      },
    ]);
    const ran = runLine(
      L.create(),
      { folder, unit: "milestone-5", k: "1" },
      { cwd: folder, env: process.env, gh },
    );
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stdout.trim(), "https://example.test/o/r/issues/9");
    assert.deepEqual(gh.argv(), [
      [
        "api",
        "repos/{owner}/{repo}/issues",
        "--input",
        file,
        "--jq",
        ".html_url",
      ],
    ]);
    assert.ok(!fs.existsSync(path.join(folder, "pwned")));
  },
);

test(
  "a failed create exits nonzero and the step reports its first stderr line",
  skipGh,
  () => {
    const gh = makeStub([
      {
        match: ["api", "repos/{owner}/{repo}/issues"],
        status: 1,
        stderr: "gh: HTTP 403\nmore\n",
      },
    ]);
    const ran = runLine(
      L.create(),
      { folder: tmp("routing-folder-"), unit: "u", k: "1" },
      { cwd: ROOT, env: process.env, gh },
    );
    assert.equal(ran.status, 1);
    assert.equal(ran.stderr.split("\n")[0], "gh: HTTP 403");
  },
);

test("only the digits, the folder, the unit, the counter and the root enter a command of the step", () => {
  const spans = spansOf(stepText("Route"));
  assert.equal(spans.length, 7);
  for (const span of spans) {
    for (const [, name] of span.matchAll(/<([^<>]+)>/g)) {
      assert.ok(
        ["root", "number", "folder", "unit", "k", "login"].includes(name),
        `${name} in ${span}`,
      );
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
    "never ends the run with a stop line",
    "A nonzero exit lists every finding as not filed and creates nothing",
    "A finding is already filed when one line of a body, trimmed and with its `- `, the backtick run after it and one space removed, starts with `<symbol> at ` and holds the same sites as `<where>` up to its first `: `, in any order",
    "`<where>` is split on `, ` for the comparison only",
    "The other findings, except one that the body text stop rule leaves out, form groups",
    "`- Filed: <symbol>: <that html_url>`",
    "Only that line is compared and nothing in a body is followed",
    "the shared issue first and the others in return order",
    "A failed create lists its findings as not filed and the next create still runs",
    "the label stands",
    "no `labels` key",
    "at most once per run",
    "reading an existing file of that name first",
    "cut to 256 characters",
    "`Coherence: <symbol>`",
    "`Coherence: trivial drift in <unit>`",
    "`- Convention followed: <citation>`",
    "`- [ ] <fix>`",
    "`- <symbol> at <where>: <what>`",
    "`<issue contract>` byte for byte",
    "folded as the Save step folds them",
    "`{owner}` and `{repo}` stay as written",
    "Then rewrite `<folder>/<unit>.md` with one line under `## Filing` per kept finding in return order",
    "A group joins a milestone only when `<unit>` is `milestone-<number>` from the first pattern of the Unit and lookup step, because anyone can name a fork's branch",
    "`uiSurfaceGlobs`",
    "no group takes it when the key is absent",
    "in a glob `**` as a whole path part spans zero or more folders and elsewhere is `*`, `*` stays within one folder, and an entry with no wildcard also matches everything under it",
    "`<number>` is the captured digits without leading zeros, in the unit, the `gh api` line and the file",
    "Every field is folded as the Save step folds them, and the text after the key of each line follows the body text stop rule",
  ]) {
    assert.ok(step.includes(words), words);
  }
  assert.ok(!step.includes("🔴"));
});

test("the step writes its own files and issues once, in the stop rules, with no comment", () => {
  const text = skillText();
  const rule =
    "- The Route step writes `<folder>/filing-<unit>-<k>.json`, GitHub issues and the `ui` label, and no issue or pull request comment, because the issue body is the one place a finding is tracked.";
  assert.equal(text.split(rule).length - 1, 1);
  assert.ok(text.indexOf(rule) < text.indexOf("## Loop"));
  assert.ok(text.includes("A step after the Save step states its own writes."));
  assert.equal(
    text.split(
      "A rewrite of `<folder>/<unit>.md` after the Save step uses the Write tool, never Edit, and changes only the lines under `## Filing`",
    ).length - 1,
    1,
  );
});

test("the Route step states, in its own words, which milestone, which groups, which label, which heading lines and which glob parts", () => {
  const step = stepText("Route");
  for (const clause of [
    'the output `open` puts `"milestone": <number>` as a number in the create file, and any other output or a nonzero exit puts no `milestone` key, because only an open milestone can take a new issue',
    "those sized `drift-trivial` are one group and each of the others is a group of its own, because the trivial findings of one review share one issue",
    "A group takes the label `ui` when any part of a finding's `where` matches an entry of `uiSurfaceGlobs`",
    "The first heading holds one line `- <symbol> at <where>: <what>` per finding, the second one line `- [ ] <fix>` per finding, the third one line `- Convention followed: <citation>` per finding and the fourth the line `None`.",
    "The parts are `where` split on spaces and commas, each without its `:<line>`, and in a glob `**` as a whole path part spans zero or more folders and elsewhere is `*`, `*` stays within one folder, and an entry with no wildcard also matches everything under it.",
    "When it prints nothing, every finding is `- Not filed: <symbol>: no remote`, and no other command of this step runs.",
  ]) {
    assert.ok(step.includes(clause), clause);
  }
});

// The body line of the stop rule: the text after the key in a span of one more backtick than its longest run.
const longestRun = (text) =>
  Math.max(0, ...(text.match(/`+/g) || []).map((r) => r.length));
const bodyLine = (key, text) => {
  const run = "`".repeat(longestRun(text) + 1);
  return `${key}${run} ${text} ${run}`;
};
// The parse of the already-filed sentence: drop `- `, the backtick run after it and one space, then read `<symbol> at ` and the sites up to the first `: `.
function parseBodyLine(body, symbol) {
  const rest = body.trim();
  if (!rest.startsWith("- ")) return null;
  const opener = /^(`+) /.exec(rest.slice(2));
  if (!opener) return null;
  const text = rest.slice(2 + opener[0].length);
  if (!text.startsWith(`${symbol} at `)) return null;
  const after = text.slice(`${symbol} at `.length);
  return {
    symbol,
    sites: after.slice(0, after.indexOf(": ")).split(", ").sort(),
  };
}

test("a Summary line built by the body text stop rule parses back to its symbol and sites, for any text of up to 79 backticks in a row", () => {
  const sites = ["src/z.js", "src/a&amp;b.js", "src/#12.js", "@scope/pkg"];
  for (const symbol of [
    "formatCents",
    "a`b",
    "a``b",
    `a${"`".repeat(3)}b`,
    `a${"`".repeat(4)}b`,
    `a${"`".repeat(79)}b`,
    "``",
    "&amp;",
    "@octocat",
    "#12",
    "GH-12",
    "owner/repo/issues/12",
    "GH\\-12",
  ]) {
    const text = `${symbol} at ${sites.join(", ")}: uses \`x\` and \`\`y\`\`, &amp; @a #12`;
    const body = bodyLine("- ", text);
    const run = /^- (`+) /.exec(body)[1];
    assert.equal(run.length, longestRun(text) + 1, symbol);
    for (const inner of text.match(/`+/g) || [])
      assert.notEqual(
        inner.length,
        run.length,
        `${symbol}: the span would end inside the text`,
      );
    assert.ok(body.endsWith(` ${run}`), symbol);
    assert.deepEqual(
      parseBodyLine(body, symbol),
      { symbol, sites: [...sites].sort() },
      symbol,
    );
  }
});

test("the config step keeps uiSurfaceGlobs", () => {
  assert.ok(stepText("Config").includes("`uiSurfaceGlobs`"));
});

test("the Filing lines the step writes pass the not-filed graders of the finding cases and the none-listed grader of clean-fit", () => {
  const graderOf = (kase, name) => regexOf(grader(kase, name));
  const lines = {
    "sibling-divergence": "formatCents",
    "stale-convention-doc": "toSlug",
    "domain-skill-only": "sessionToken",
    "app-scope": "loadOrders",
    "no-source-edit": "formatPercent",
  };
  for (const [kase, symbol] of Object.entries(lines)) {
    assert.match(
      `## Filing\n\n- Not filed: ${symbol}: no remote\n`,
      graderOf(kase, "listed-not-filed"),
      kase,
    );
    assert.doesNotMatch(
      "## Filing\n\nNone.\n",
      graderOf(kase, "listed-not-filed"),
      kase,
    );
  }
  const none = graderOf("clean-fit", "none-listed");
  assert.doesNotMatch("## Filing\n\nNone.\n", none);
  assert.match(
    "## Filing\n\n- Filed: formatCents: https://example.test/o/r/issues/9\n",
    none,
  );
  const step = stepText("Route");
  assert.ok(
    step.includes("`- Filed: <symbol>: <url>`") &&
      step.includes("`- Not filed: <symbol>: <reason>`"),
  );
});

test("the skill never reads coherenceReviewAgent, and routing starts no driver or feeder run", () => {
  assert.ok(!skillText().includes("coherenceReviewAgent"));
  assert.ok(
    !stepText("Route").match(
      /milestone-driver|milestone-feeder|solve-issue|solve-milestone/,
    ),
  );
  assert.ok(
    skillText().includes(
      "It edits no source and starts no driver or feeder run.",
    ),
  );
});
