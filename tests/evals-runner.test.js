"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { spawnSync } = require("node:child_process");
const { createRepo } = require("./helpers/repo.js");
const { run, CAPS } = require("../scripts/evals.js");

const REPO_ROOT = path.resolve(__dirname, "..");
const SKIP_STUB =
  process.platform === "win32" && "the stub claude is a POSIX executable";
const PLUGIN = "milestone-driver";
const HEADER =
  "| case | score | arm | model | judge model |\n| --- | --- | --- | --- | --- |\n";

// The stub records its argv and the entries of <target>/evals, then writes one
// aggregate-result.json for a one-case fixture unless STUB_MODE says otherwise.
const STUB_SOURCE = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const target = argv[2];
const evalsDir = path.join(target, 'evals');
const entries = fs.existsSync(evalsDir) ? fs.readdirSync(evalsDir).sort() : [];
fs.appendFileSync(path.join(__dirname, 'calls.log'), JSON.stringify({ argv, target, entries }) + '\\n');
const mode = process.env.STUB_MODE || 'ok';
if (mode === 'none') process.exit(3);
if (mode === 'bigerr') {
  const chunk = 'x'.repeat(1023) + '\\n';
  for (let i = 0; i < 2048; i += 1) process.stderr.write(chunk);
}
if (mode === 'stderr') {
  console.error('boom: not logged in');
  process.exit(2);
}
if (mode === 'resultsfile') {
  fs.writeFileSync(path.join(evalsDir, 'results'), 'not a folder');
  process.exit(0);
}
if (mode === 'oldfolder') {
  for (const [name, caseName] of [['a-new', 'case-one'], ['old-ts', 'wrong']]) {
    const folder = path.join(evalsDir, 'results', name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'aggregate-result.json'), JSON.stringify({ cases: [{ name: caseName, aggregates: { score: 1 } }] }));
  }
  process.exit(0);
}
const dir = path.join(evalsDir, 'results', mode === 'fixed' ? 'fixed-ts' : String(process.hrtime.bigint()));
fs.mkdirSync(dir, { recursive: true });
if (mode === 'noagg') {
  fs.writeFileSync(path.join(dir, 'log.txt'), 'paid output');
  process.exit(0);
}
const caseAt = argv.indexOf('--case');
const caseName = caseAt >= 0 && !/[*?]/.test(argv[caseAt + 1]) ? argv[caseAt + 1] : 'case-one';
const aggregate = { cases: [{ name: caseName, aggregates: { score: 0.8333 } }] };
if (mode === 'partial' || mode === 'signal-partial') Object.assign(aggregate, { partial: true, partialReason: 'cost cap reached' });
if (mode === 'names') aggregate.cases = [{ name: 'a|b', aggregates: { score: 1 } }];
if (mode === 'spaces') aggregate.cases = [{ name: '  a \\t b\\n  c ', aggregates: { score: 1 } }];
if (mode === 'badname') aggregate.cases = [{ name: 'good', aggregates: { score: 1 } }, { name: 7 }];
const raw = mode.startsWith('raw:') ? mode.slice(4) : JSON.stringify(aggregate);
fs.writeFileSync(path.join(dir, 'aggregate-result.json'), raw);
if (mode.startsWith('signal')) process.kill(process.pid, 'SIGKILL');
`;

function setup(t, { git = false } = {}) {
  const repo = git ? createRepo() : null;
  const root = repo ? repo.root : makeTemp("evals-runner-");
  const stubDir = makeTemp("claude-stub-");
  fs.writeFileSync(path.join(stubDir, "claude"), STUB_SOURCE, { mode: 0o755 });
  t.after(() => {
    if (repo) repo.dispose();
    else fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stubDir, { recursive: true, force: true });
  });
  const evalsDir = path.join(root, "plugins", PLUGIN, "evals");
  fs.mkdirSync(path.join(evalsDir, "case-one"), { recursive: true });
  fs.writeFileSync(
    path.join(evalsDir, "case-one", "prompt.md"),
    "Say hello.\n",
  );
  return {
    repo,
    root,
    evalsDir,
    results: path.join(evalsDir, "RESULTS.md"),
    calls() {
      const log = path.join(stubDir, "calls.log");
      if (!fs.existsSync(log)) return [];
      return fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    },
    exec(argv, mode = "ok") {
      const base = repo ? repo.env : process.env;
      const env = {
        ...base,
        PATH: [stubDir, base.PATH].join(path.delimiter),
        STUB_MODE: mode,
      };
      return run({ root, argv, env });
    },
  };
}

test(
  "runs claude once with the target first and the fixed flags, then writes the row",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN]);
    assert.equal(out.code, 0);
    const calls = s.calls();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, [
      "plugin",
      "eval",
      path.join(s.root, "plugins", PLUGIN),
      "--runs",
      "3",
      "--ablation",
      "none",
      "--scaffold",
      "--trust-plugin",
      "--no-publish",
      "--model",
      "claude-sonnet-5-5",
      "--judge-model",
      "claude-sonnet-5-5",
      "--max-cost-usd",
      "40",
    ]);
    assert.equal(
      fs.readFileSync(s.results, "utf8"),
      `${HEADER}| case-one | 0.83 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
    );
  },
);

test(
  "every run of white space in a case name becomes one space and the name is trimmed",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    assert.equal(s.exec([PLUGIN], "spaces").code, 0);
    assert.equal(
      fs.readFileSync(s.results, "utf8"),
      `${HEADER}| a b c | 1.00 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
    );
  },
);

function setupOld(t) {
  const s = setup(t, { git: true });
  fs.mkdirSync(path.join(s.repo.root, "old-src"), { recursive: true });
  fs.writeFileSync(path.join(s.repo.root, "old-src", "skill.md"), "old\n");
  s.repo.git(["add", "old-src"]);
  s.repo.git(["commit", "-m", "old plugin"]);
  s.repo.git(["update-ref", `refs/old/${PLUGIN}`, "HEAD"]);
  s.resultsDir = path.join(s.evalsDir, "results");
  s.kept = () =>
    fs.existsSync(s.resultsDir) ? fs.readdirSync(s.resultsDir).sort() : [];
  return s;
}

test(
  "--old copies the results folder to old-<name> before it removes the temp folder",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    assert.equal(s.exec([PLUGIN, "--old"]).code, 0);
    const [call] = s.calls();
    assert.equal(fs.existsSync(call.target), false);
    const kept = s.kept();
    assert.equal(kept.length, 1);
    assert.match(kept[0], /^old-\d+$/);
    assert.ok(
      fs.existsSync(path.join(s.resultsDir, kept[0], "aggregate-result.json")),
    );
  },
);

test(
  "--old keeps the files of a result that cannot be read",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    const out = s.exec([PLUGIN, "--old"], "raw:{not json");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.equal(fs.existsSync(s.results), false);
    const [call] = s.calls();
    assert.equal(fs.existsSync(call.target), false);
    const kept = s.kept();
    assert.equal(kept.length, 1);
    assert.ok(
      fs.existsSync(path.join(s.resultsDir, kept[0], "aggregate-result.json")),
    );
  },
);

test(
  "--old keeps a results folder that holds no aggregate",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    const out = s.exec([PLUGIN, "--old"], "noagg");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.match(out.lines[0], /no new aggregate-result\.json/);
    const kept = s.kept();
    assert.equal(kept.length, 1);
    assert.match(kept[0], /^old-/);
    assert.equal(
      fs.readFileSync(path.join(s.resultsDir, kept[0], "log.txt"), "utf8"),
      "paid output",
    );
  },
);

test(
  "--old gives a second copy of the same name a -2 and -3 suffix",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    for (let i = 0; i < 3; i += 1) {
      assert.equal(s.exec([PLUGIN, "--old"], "fixed").code, 0);
    }
    assert.deepEqual(s.kept(), [
      "old-fixed-ts",
      "old-fixed-ts-2",
      "old-fixed-ts-3",
    ]);
  },
);

test(
  "--old leaves the temp folder and prints its path on one line when the copy fails",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    fs.writeFileSync(s.resultsDir, "not a folder");
    const out = s.exec([PLUGIN, "--old"]);
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.equal(fs.existsSync(s.results), false);
    const [call] = s.calls();
    t.after(() => fs.rmSync(call.target, { recursive: true, force: true }));
    assert.ok(out.lines[0].includes(call.target), out.lines[0]);
    assert.ok(fs.existsSync(path.join(call.target, "evals", "results")));
  },
);

test(
  "--old that adds no results folder reports its own error and makes no results folder",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    fs.writeFileSync(s.resultsDir, "not a folder");
    const out = s.exec([PLUGIN, "--old"], "none");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.match(out.lines[0], /no new aggregate-result\.json/);
    const [call] = s.calls();
    assert.equal(fs.existsSync(call.target), false);
    assert.equal(fs.readFileSync(s.resultsDir, "utf8"), "not a folder");
  },
);

test("the cost caps match the brief", () => {
  assert.deepEqual(CAPS, {
    "milestone-bootstrapper": 20,
    "milestone-coherence-reviewer": 25,
    "milestone-driver": 40,
    "milestone-feeder": 120,
    "milestone-designer": 30,
  });
});

test(
  "a second run appends below the first without a second header",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    s.exec([PLUGIN]);
    s.exec([PLUGIN]);
    const text = fs.readFileSync(s.results, "utf8");
    assert.equal(
      text.split("\n").filter((l) => l.startsWith("| case-one")).length,
      2,
    );
    assert.equal(text.split("| case | score").length, 2);
  },
);

test(
  "--case adds the glob to the argv and nothing else changes",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    s.exec([PLUGIN]);
    s.exec([PLUGIN, "--case", "case-*"]);
    const [plain, filtered] = s.calls().map((c) => c.argv);
    assert.deepEqual(
      filtered.filter(
        (a, i) => !(a === "--case" || filtered[i - 1] === "--case"),
      ),
      plain,
    );
    assert.equal(filtered[filtered.indexOf("--case") + 1], "case-*");
  },
);

test(
  "workflow scripts add one --allow-tools entry each, last in the argv",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const wf = path.join(s.root, "plugins", PLUGIN, "workflows");
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(
      path.join(wf, "a.js"),
      "export const meta = { name: 'alpha', description: 'x' };\n",
    );
    fs.writeFileSync(
      path.join(wf, "b.js"),
      "export const meta = {\n  description: 'y',\n  name: \"beta\",\n};\n",
    );
    s.exec([PLUGIN, "--case", "case-*"]);
    const argv = s.calls()[0].argv;
    assert.deepEqual(argv.slice(-4), [
      "--allow-tools",
      `Workflow(${PLUGIN}:alpha)`,
      "--allow-tools",
      `Workflow(${PLUGIN}:beta)`,
    ]);
    assert.equal(argv.filter((a) => a === "--allow-tools").length, 2);
  },
);

test(
  "cases with one grant set run as one invocation with one --allow-tools entry per tool outside the read-only set, sorted, after the Workflow grants",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(
      path.join(s.evalsDir, "case-one", "prompt.md"),
      "---\nallowed_tools: [Skill, Read, Bash, Write]\n---\nSay hello.\n",
    );
    const nested = path.join(s.evalsDir, "group", "case-two");
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(
      path.join(nested, "prompt.md"),
      "---\nallowed_tools: [Glob, Grep, Write, Bash, TaskUpdate, AskUserQuestion, Agent, TodoWrite, NotebookRead]\n---\nSay hi.\n",
    );
    const wf = path.join(s.root, "plugins", PLUGIN, "workflows");
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(
      path.join(wf, "a.js"),
      "export const meta = { name: 'alpha', description: 'x' };\n",
    );
    s.exec([PLUGIN]);
    assert.equal(s.calls().length, 1);
    const argv = s.calls()[0].argv;
    assert.ok(!argv.includes("--case"));
    assert.equal(argv[argv.indexOf("--max-cost-usd") + 1], String(CAPS[PLUGIN]));
    const grants = argv.slice(argv.indexOf("--allow-tools"));
    assert.deepEqual(grants, [
      "--allow-tools",
      `Workflow(${PLUGIN}:alpha)`,
      "--allow-tools",
      "Bash",
      "--allow-tools",
      "Write",
    ]);
  },
);

// The grant list of an invocation applies to every case in it, so a case that leaves out Write or Edit must not share one with a case that names them.
test(
  "cases with different grant sets run one invocation each, with only their own grants, the Workflow grants and their share of the cap",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(
      path.join(s.evalsDir, "case-one", "prompt.md"),
      "---\nallowed_tools: [Skill, Read, Bash, Write]\n---\nSay hello.\n",
    );
    const two = path.join(s.evalsDir, "group", "case-two");
    fs.mkdirSync(two, { recursive: true });
    fs.writeFileSync(
      path.join(two, "prompt.md"),
      "---\nname: second\nallowed_tools: [Skill, Read, Bash]\n---\nSay hi.\n",
    );
    const wf = path.join(s.root, "plugins", PLUGIN, "workflows");
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(
      path.join(wf, "a.js"),
      "export const meta = { name: 'alpha', description: 'x' };\n",
    );
    const out = s.exec([PLUGIN]);
    assert.equal(out.code, 0, out.lines.join("\n"));
    const calls = s.calls().map((c) => c.argv);
    assert.equal(calls.length, 2);
    const half = String(CAPS[PLUGIN] / 2);
    const cases = calls.map((argv) => argv[argv.indexOf("--case") + 1]);
    assert.deepEqual(cases.sort(), ["case-one", "second"]);
    for (const argv of calls) {
      assert.equal(argv[argv.indexOf("--max-cost-usd") + 1], half);
      const grants = argv.slice(argv.indexOf("--allow-tools"));
      const own = argv.includes("case-one") ? ["Bash", "Write"] : ["Bash"];
      assert.deepEqual(
        grants,
        [`Workflow(${PLUGIN}:alpha)`, ...own].flatMap((g) => ["--allow-tools", g]),
      );
    }
    const rows = fs.readFileSync(s.results, "utf8").split("\n").filter((l) => l.startsWith("| ")).map((l) => l.split(" | ")[0]);
    assert.deepEqual(rows.filter((r) => r === "| case-one" || r === "| second").sort(), ["| case-one", "| second"]);
  },
);

test(
  "a user --case glob limits the cases before they are grouped",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(
      path.join(s.evalsDir, "case-one", "prompt.md"),
      "---\nallowed_tools: [Bash, Write]\n---\nSay hello.\n",
    );
    const two = path.join(s.evalsDir, "other-two");
    fs.mkdirSync(two, { recursive: true });
    fs.writeFileSync(path.join(two, "prompt.md"), "---\nallowed_tools: [Bash]\n---\nSay hi.\n");
    s.exec([PLUGIN, "--case", "case-*"]);
    const calls = s.calls().map((c) => c.argv);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][calls[0].indexOf("--case") + 1], "case-*");
    assert.deepEqual(calls[0].slice(calls[0].indexOf("--allow-tools")), ["--allow-tools", "Bash", "--allow-tools", "Write"]);
  },
);

test(
  "a string-form allowed_tools splits on commas outside parentheses only",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(
      path.join(s.evalsDir, "case-one", "prompt.md"),
      '---\nallowed_tools: "Read, Bash(a,b), Write"\n---\nSay hello.\n',
    );
    s.exec([PLUGIN]);
    const argv = s.calls()[0].argv;
    assert.deepEqual(argv.slice(argv.indexOf("--allow-tools")), [
      "--allow-tools",
      "Bash(a,b)",
      "--allow-tools",
      "Write",
    ]);
  },
);

test(
  "a case with allowed_tools of read-only tools only adds no --allow-tools",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(
      path.join(s.evalsDir, "case-one", "prompt.md"),
      "---\nallowed_tools: [Skill, Read, Glob, Grep]\n---\nSay hello.\n",
    );
    s.exec([PLUGIN]);
    assert.ok(!s.calls()[0].argv.includes("--allow-tools"));
  },
);

test(
  "a plugin with no workflows gets no --allow-tools",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    s.exec([PLUGIN]);
    assert.ok(!s.calls()[0].argv.includes("--allow-tools"));
  },
);

test(
  "--old runs the export, writes old rows, and removes the temp folder",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t, { git: true });
    const { repo } = s;
    fs.mkdirSync(path.join(repo.root, "old-src"), { recursive: true });
    fs.writeFileSync(path.join(repo.root, "old-src", "skill.md"), "old\n");
    repo.git(["add", "old-src"]);
    repo.git(["commit", "-m", "old plugin"]);
    repo.git(["update-ref", `refs/old/${PLUGIN}`, "HEAD"]);
    fs.writeFileSync(s.results, `${HEADER}| case-one | 0.50 | new | m | j |\n`);
    fs.mkdirSync(path.join(s.evalsDir, "results", "earlier"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(s.evalsDir, "results", "earlier", "x.json"),
      "{}",
    );

    const out = s.exec([PLUGIN, "--old"]);
    assert.equal(out.code, 0);
    const [call] = s.calls();
    assert.notEqual(call.target, path.join(repo.root, "plugins", PLUGIN));
    assert.equal(call.argv[2], call.target);
    assert.deepEqual(call.entries, ["case-one"]);
    assert.equal(fs.existsSync(call.target), false);
    const text = fs.readFileSync(s.results, "utf8");
    assert.match(text, /\| case-one \| 0\.50 \| new \|/);
    assert.match(
      text,
      /\| case-one \| 0\.83 \| old \| claude-sonnet-5-5 \| claude-sonnet-5-5 \|\n$/,
    );
  },
);

test(
  "--old keeps the temp folder and prints the copy line when the scan of the export's results fails",
  { skip: SKIP_STUB },
  (t) => {
    const s = setupOld(t);
    const out = s.exec([PLUGIN, "--old"], "resultsfile");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    const [call] = s.calls();
    t.after(() => fs.rmSync(call.target, { recursive: true, force: true }));
    assert.match(
      out.lines[0],
      /^could not copy the eval results, they stay in /,
    );
    assert.ok(out.lines[0].includes(call.target), out.lines[0]);
    assert.ok(fs.existsSync(path.join(call.target, "evals", "results")));
    assert.equal(fs.existsSync(s.results), false);
  },
);

test(
  "a results folder named old-<name> that appears during a new-arm run is not read",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    assert.equal(s.exec([PLUGIN], "oldfolder").code, 0);
    assert.equal(
      fs.readFileSync(s.results, "utf8"),
      `${HEADER}| case-one | 1.00 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
    );
  },
);

test(
  "--old with no refs/old/<plugin> exits 1 naming old-refs.js and starts no claude",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t, { git: true });
    const out = s.exec([PLUGIN, "--old"]);
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.match(out.lines[0], /node scripts\/old-refs\.js/);
    assert.equal(s.calls().length, 0);
  },
);

test(
  "an unknown plugin exits 1 with one line listing the five names",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec(["nope"]);
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    for (const name of Object.keys(CAPS))
      assert.ok(out.lines[0].includes(name));
    assert.equal(s.calls().length, 0);
  },
);

test("the CLI exits 1 on an unknown plugin and prints one line", () => {
  const out = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "scripts", "evals.js"), "nope"],
    { encoding: "utf8" },
  );
  assert.equal(out.status, 1);
  assert.equal(out.stdout.trim().split("\n").length, 1);
});

test(
  "a run with no new aggregate-result.json exits 1 and leaves RESULTS.md unchanged",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.writeFileSync(s.results, `${HEADER}| case-one | 0.50 | new | m | j |\n`);
    const before = fs.readFileSync(s.results, "utf8");
    const out = s.exec([PLUGIN], "none");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.equal(fs.readFileSync(s.results, "utf8"), before);
  },
);

test(
  "a partial run still writes its rows and prints partialReason on one line",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "partial");
    assert.equal(out.code, 0);
    assert.deepEqual(out.lines, ["partial run: cost cap reached"]);
    assert.match(
      fs.readFileSync(s.results, "utf8"),
      /\| case-one \| 0\.83 \| new \|/,
    );
  },
);

test("a null or missing score is written as n/a", { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const out = s.exec(
    [PLUGIN],
    'raw:{"cases":[{"name":"c1","aggregates":{"score":null}},{"name":"c2"}]}',
  );
  assert.equal(out.code, 0);
  assert.equal(
    fs.readFileSync(s.results, "utf8"),
    `${HEADER}| c1 | n/a | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n| c2 | n/a | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
  );
});

test(
  "a bad aggregate-result.json shape or a parse error exits 1 with one line and no rows",
  { skip: SKIP_STUB },
  (t) => {
    for (const raw of ["[]", '{"cases":[null]}', '{"cases":{}}', "not json"]) {
      const s = setup(t);
      const out = s.exec([PLUGIN], `raw:${raw}`);
      assert.equal(out.code, 1, raw);
      assert.equal(out.lines.length, 1, raw);
      assert.match(out.lines[0], /^aggregate-result\.json /);
      assert.equal(fs.existsSync(s.results), false, raw);
    }
  },
);

test(
  "the no-result line keeps its text and adds the last stderr line or the spawn error",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "stderr");
    assert.equal(out.lines.length, 1);
    assert.equal(
      out.lines[0],
      "the eval run left no new aggregate-result.json: boom: not logged in",
    );
    const gone = makeTemp("no-claude-");
    t.after(() => fs.rmSync(gone, { recursive: true, force: true }));
    const missing = run({
      root: s.root,
      argv: [PLUGIN],
      env: { ...process.env, PATH: gone },
    });
    assert.match(
      missing.lines[0],
      /^the eval run left no new aggregate-result\.json: .*ENOENT/,
    );
  },
);

test(
  "--old for a plugin with no evals folder exits 1 naming it",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    fs.rmSync(s.evalsDir, { recursive: true, force: true });
    const out = s.exec([PLUGIN, "--old"]);
    assert.equal(out.code, 1);
    assert.deepEqual(out.lines, [`plugins/${PLUGIN}/evals does not exist`]);
  },
);

test(
  "a --case value that starts with -- is rejected and starts no claude",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN, "--case", "--old"]);
    assert.equal(out.code, 1);
    assert.match(out.lines[0], /--case needs a glob/);
    assert.equal(s.calls().length, 0);
  },
);

test(
  "the allow list takes the top-level meta name, not one in phases or after a comment",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const wf = path.join(s.root, "plugins", PLUGIN, "workflows");
    fs.mkdirSync(wf, { recursive: true });
    fs.writeFileSync(
      path.join(wf, "a.js"),
      "export const meta = {\n  phases: [{ name: 'inner' }],\n  name: 'outer',\n};\n",
    );
    fs.writeFileSync(
      path.join(wf, "b.js"),
      "// the meta { block } is below\n/* export const meta = { name: 'fake' } } */\nexport const meta = { description: 'a } b', name: 'gamma' };\n",
    );
    s.exec([PLUGIN]);
    assert.deepEqual(s.calls()[0].argv.slice(-4), [
      "--allow-tools",
      `Workflow(${PLUGIN}:outer)`,
      "--allow-tools",
      `Workflow(${PLUGIN}:gamma)`,
    ]);
  },
);

test(
  "more than 1 MB on stderr does not kill the run and its rows are written",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "bigerr");
    assert.equal(out.code, 0);
    assert.deepEqual(out.lines, []);
    assert.match(fs.readFileSync(s.results, "utf8"), /\| case-one \| 0\.83 \|/);
  },
);

test(
  "a run that wrote its result and then ended by a signal keeps the rows and prints one partial line",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "signal");
    assert.equal(out.code, 0);
    assert.deepEqual(out.lines, ["partial run: claude ended by SIGKILL"]);
    assert.match(fs.readFileSync(s.results, "utf8"), /\| case-one \| 0\.83 \|/);
  },
);

test(
  "a signal end on a partial aggregate prints both lines, the signal first",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "signal-partial");
    assert.equal(out.code, 0);
    assert.deepEqual(out.lines, [
      "partial run: claude ended by SIGKILL",
      "partial run: cost cap reached",
    ]);
  },
);

test(
  "a claude exit with no new result still exits 1 and writes nothing",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "none");
    assert.equal(out.code, 1);
    assert.equal(fs.existsSync(s.results), false);
  },
);

test("a | in a case name is written as \\|", { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  assert.equal(s.exec([PLUGIN], "names").code, 0);
  assert.equal(
    fs.readFileSync(s.results, "utf8"),
    `${HEADER}| a\\|b | 1.00 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
  );
});

test(
  "a case whose name is not a string exits 1 before any row is written",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    const out = s.exec([PLUGIN], "badname");
    assert.equal(out.code, 1);
    assert.equal(out.lines.length, 1);
    assert.match(out.lines[0], /name/);
    assert.equal(fs.existsSync(s.results), false);
  },
);

test("the allow list reads a quoted name key", { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const wf = path.join(s.root, "plugins", PLUGIN, "workflows");
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(
    path.join(wf, "a.js"),
    'export const meta = { "name": "dq", description: "x" };\n',
  );
  fs.writeFileSync(
    path.join(wf, "b.js"),
    "export const meta = { description: 'y', 'name': 'sq' };\n",
  );
  assert.equal(s.exec([PLUGIN]).code, 0);
  assert.deepEqual(s.calls()[0].argv.slice(-4), [
    "--allow-tools",
    `Workflow(${PLUGIN}:dq)`,
    "--allow-tools",
    `Workflow(${PLUGIN}:sq)`,
  ]);
});

test(
  "--old removes a stale evals/ from the exported tree before the copy",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t, { git: true });
    const { repo } = s;
    fs.mkdirSync(path.join(repo.root, "evals", "stale-case"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repo.root, "evals", "stale-case", "p.md"),
      "x\n",
    );
    repo.git(["add", "evals"]);
    repo.git(["commit", "-m", "old evals"]);
    repo.git(["update-ref", `refs/old/${PLUGIN}`, "HEAD"]);
    assert.equal(s.exec([PLUGIN, "--old"]).code, 0);
    assert.deepEqual(s.calls()[0].entries, ["case-one"]);
  },
);

test(
  "--old extracts from stdin whatever TAPE names",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t, { git: true });
    s.repo.git(["update-ref", `refs/old/${PLUGIN}`, "HEAD"]);
    s.repo.env.TAPE = path.join(s.root, "no-such-tape");
    assert.equal(s.exec([PLUGIN, "--old"]).code, 0);
  },
);

test(
  "a plugin name that is an Object.prototype key is unknown",
  { skip: SKIP_STUB },
  (t) => {
    const s = setup(t);
    for (const name of ["constructor", "toString", "__proto__"]) {
      const out = s.exec([name]);
      assert.equal(out.code, 1, name);
      assert.equal(out.lines.length, 1, name);
      assert.ok(out.lines[0].startsWith("unknown plugin"), out.lines[0]);
    }
    assert.equal(s.calls().length, 0);
  },
);

test(
  "a RESULTS.md of only white space is rewritten with the header",
  { skip: SKIP_STUB },
  (t) => {
    for (const blank of ["", "  \n\n", "\t\n"]) {
      const s = setup(t);
      fs.writeFileSync(s.results, blank);
      assert.equal(s.exec([PLUGIN]).code, 0);
      assert.equal(
        fs.readFileSync(s.results, "utf8"),
        `${HEADER}| case-one | 0.83 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
        JSON.stringify(blank),
      );
    }
  },
);

test(
  "a partial aggregate with no usable reason prints no reason given",
  { skip: SKIP_STUB },
  (t) => {
    for (const reason of [
      "",
      ',"partialReason":7',
      ',"partialReason":""',
      ',"partialReason":"  "',
    ]) {
      const s = setup(t);
      const out = s.exec(
        [PLUGIN],
        `raw:{"cases":[{"name":"c"}],"partial":true${reason}}`,
      );
      assert.equal(out.code, 0, reason);
      assert.deepEqual(out.lines, ["partial run: no reason given"], reason);
    }
  },
);

test("docs/live-check.md has the title, the sentence and the five sections in order", () => {
  const text = fs.readFileSync(
    path.join(REPO_ROOT, "docs", "live-check.md"),
    "utf8",
  );
  assert.match(text, /^# .+\n/);
  assert.ok(
    text.includes(
      "Each section lists the commands of one live run on a throwaway repo.",
    ),
  );
  const headings = text.split("\n").filter((l) => l.startsWith("## "));
  assert.deepEqual(headings, [
    "## milestone-bootstrapper",
    "## milestone-designer",
    "## milestone-feeder",
    "## milestone-driver",
    "## milestone-coherence-reviewer",
  ]);
});
