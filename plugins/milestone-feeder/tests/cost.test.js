"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, isolateGit } = require("../../../tests/helpers/repo.js");
const { tempPool } = require("../../../tests/helpers/temp.js");

// In-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
isolateGit();

const COST = path.resolve(__dirname, "..", "scripts", "cost.js");
const PRICES = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "contracts", "prices.json"), "utf8"));
const { execute } = require(COST);
const { estimate } = require("../contracts/estimate.js");

const SINCE = "2026-12-03T10:00:00Z";
// The run folder is stamped by step 4, a little after the start time of step 1.
const RUN = "20261203T100040Z";
const RECORD = "cost-20261203T100000Z.json";
const KEYS = ["since", "until", "session", "prices", "models", "agents", "totalUsd", "unpriced"];
const LINE_KEYS = ["ok", "file", "totalUsd", "mainUsd", "unpriced", "lines"];
const newRepo = repoPool();
const newTemp = tempPool();

const costLine = (total, main, file, partial = "") =>
  `Cost: $${total}${partial} at API token prices of ${PRICES.asOf}, main session $${main}. Far less on a Pro, Max or Ultra subscription. Record: ${file}`;

// A Sonnet 5.6 input token costs $2 a million, so a count of 1,000,000 is $2.00.
const msg = (id, input, { model = "claude-sonnet-5-6", at = "2026-12-03T10:00:05Z" } = {}) => ({
  type: "assistant",
  timestamp: at,
  message: { id, model, usage: { input_tokens: input, output_tokens: 0 } },
});

function world({ since = SINCE } = {}) {
  const repo = newRepo();
  const config = newTemp("feeder-cost-");
  const projects = path.join(config, "projects", "-sample");
  fs.mkdirSync(projects, { recursive: true });
  const feeder = path.join(repo.root, ".milestone-config", ".runtime", "feeder");
  const folder = path.join(feeder, RUN);
  fs.mkdirSync(folder, { recursive: true });
  if (since !== null) fs.writeFileSync(path.join(folder, "since.txt"), `${since}\n`);
  return { repo, root: repo.root, projects, folder, env: { CLAUDE_CODE_SESSION_ID: "s-1", CLAUDE_CONFIG_DIR: config } };
}

function put(w, rel, lines) {
  const file = path.join(w.projects, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
}

const main = (w, lines) => put(w, "s-1.jsonl", lines);

function agent(w, workflow, name, agentType, lines) {
  put(w, `s-1/subagents/workflows/${workflow}/agent-${name}.jsonl`, lines);
  put(w, `s-1/subagents/workflows/${workflow}/agent-${name}.meta.json`, [{ agentType }]);
}

function call(w, argv = ["--repo", w.root, "--run", RUN], env = w.env) {
  const r = execute(argv, { env });
  assert.equal(r.stderr, "");
  assert.equal(r.stdout.split("\n").filter(Boolean).length, 1, r.stdout);
  return { status: r.status, line: JSON.parse(r.stdout) };
}

const readRecord = (w) => JSON.parse(fs.readFileSync(path.join(w.folder, RECORD), "utf8"));

test("--start prints the current UTC time without milliseconds and reads nothing", () => {
  const r = execute(["--start"], { env: {}, now: () => Date.parse("2026-12-03T10:15:30.987Z") });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '{"ok":true,"since":"2026-12-03T10:15:30Z"}\n');
});

test("a plain run writes cost-<stamp>.json into its run folder with the keys of the driver's record and prints the Cost line", () => {
  const w = world();
  main(w, [msg("before", 9_000_000, { at: "2026-12-03T09:59:59Z" }), msg("m1", 1_000_000)]);
  agent(w, "wf_1", "a1", "milestone-feeder:issue-author", [msg("w1", 500_000)]);

  const r = call(w);
  assert.equal(r.status, 0, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.line), LINE_KEYS);
  assert.equal(r.line.file, path.join(w.folder, RECORD));
  assert.equal(r.line.totalUsd, 3);
  assert.equal(r.line.mainUsd, 2);
  assert.deepEqual(r.line.lines, [costLine("3.00", "2.00", r.line.file)]);

  const record = readRecord(w);
  assert.deepEqual(Object.keys(record), KEYS);
  assert.equal(record.since, SINCE);
  assert.match(record.until, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(record.session, "s-1");
  assert.deepEqual(record.prices, { source: PRICES.source, asOf: PRICES.asOf });
  assert.deepEqual(record.agents.map((a) => a.agent), ["main", "milestone-feeder:issue-author"]);
});

test("a roadmap run writes one record for the whole run, with its split, slice and author calls in it", () => {
  const w = world();
  for (const position of ["m1", "m2"]) fs.mkdirSync(path.join(w.folder, position));
  main(w, [msg("m1", 1_000_000)]);
  agent(w, "wf_split", "s", "milestone-feeder:roadmap-splitter", [msg("split", 100_000)]);
  agent(w, "wf_slices", "r", "milestone-feeder:architect", [msg("slice", 200_000)]);
  agent(w, "wf_m1", "a", "milestone-feeder:issue-author", [msg("one", 300_000)]);
  agent(w, "wf_m2", "b", "milestone-feeder:issue-author", [msg("two", 400_000)]);

  assert.equal(call(w).status, 0);
  assert.deepEqual(fs.readdirSync(w.folder).sort(), [RECORD, "m1", "m2", "since.txt"]);
  for (const position of ["m1", "m2"]) assert.deepEqual(fs.readdirSync(path.join(w.folder, position)), []);
  const record = readRecord(w);
  assert.equal(record.models[0].messages, 5);
  assert.equal(record.models[0].input, 2_000_000);
  assert.deepEqual(record.agents.map((a) => a.agent), ["main", "milestone-feeder:architect", "milestone-feeder:issue-author", "milestone-feeder:roadmap-splitter"]);
});

test("a stopped run, whose folder holds no body and no plan file, still writes its record", () => {
  const w = world();
  main(w, [msg("m1", 1_000_000)]);
  const r = call(w);
  assert.equal(r.status, 0, JSON.stringify(r));
  assert.deepEqual(fs.readdirSync(w.folder).sort(), [RECORD, "since.txt"]);
  assert.deepEqual(r.line.lines, [costLine("2.00", "2.00", r.line.file)]);
});

test("a run with an unpriced message prints the partial line and then names the models", () => {
  const w = world();
  main(w, [
    msg("m1", 1_000_000),
    msg("u1", 10, { model: "claude-sample-2" }),
    msg("u2", 10, { model: "claude-sample-1" }),
  ]);
  const r = call(w);
  assert.equal(r.status, 0, JSON.stringify(r));
  assert.deepEqual(r.line.unpriced, ["claude-sample-1", "claude-sample-2"]);
  assert.deepEqual(r.line.lines, [costLine("2.00", "2.00", r.line.file, " (partial)"), "Unpriced: claude-sample-1, claude-sample-2"]);
});

test("a failed cost call prints the skipped line with its reason and writes nothing", () => {
  const skipped = (w, r, status, reason) => {
    assert.equal(r.status, status, JSON.stringify(r));
    const said = status === 1 ? r.line.stop : r.line.error;
    assert.match(said, reason);
    assert.deepEqual(r.line.lines, [`Cost record skipped: ${said}`]);
    assert.ok(!/[\r\n]/.test(said));
    assert.equal(fs.existsSync(path.join(w.folder, RECORD)), false);
    assert.equal(fs.existsSync(path.join(w.root, ".milestone-feeder")), false);
  };
  for (const since of [null, "", "yesterday", "2026-02-30T10:00:00Z"]) {
    const w = world({ since });
    main(w, [msg("m1", 1)]);
    skipped(w, call(w), 1, /^no start time$/);
  }
  const w = world();
  main(w, [msg("m1", 1)]);
  skipped(w, call(w, undefined, { CLAUDE_CONFIG_DIR: w.env.CLAUDE_CONFIG_DIR }), 1, /CLAUDE_CODE_SESSION_ID/);
  skipped(w, call(w, undefined, { ...w.env, CLAUDE_CODE_SESSION_ID: "s-2" }), 1, /0 transcripts/);
  skipped(w, call(w, ["--repo", w.root, "--run", "20261203T100041Z"]), 1, /no run folder/);
  skipped(w, call(w, ["--repo", path.join(w.root, "missing"), "--run", RUN]), 1, /missing/);
  for (const argv of [[], ["--repo", w.root], ["--repo", w.root, "--run", ".."], ["--repo", w.root, "--run", `${RUN}/m1`], ["--run", RUN, "--repo", w.root, "x"]]) {
    skipped(w, call(w, argv), 2, /^usage: /);
  }
});

const LINKS = { skip: process.platform === "win32" && "creating a link needs elevated rights on Windows" };

test("a link in the export or a clone of the run folder still gets its record", LINKS, () => {
  const w = world();
  main(w, [msg("m1", 1_000_000)]);
  const outside = newTemp("feeder-cost-outside-");
  for (const rel of ["export", "repos/sample"]) {
    fs.mkdirSync(path.join(w.folder, rel), { recursive: true });
    fs.symlinkSync(outside, path.join(w.folder, rel, "linked"));
  }
  const r = call(w);
  assert.equal(r.status, 0, JSON.stringify(r));
  assert.equal(r.line.file, path.join(w.folder, RECORD));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("a link on the path of the run folder or at the record name stops the record, and nothing is written through it", LINKS, () => {
  const outside = newTemp("feeder-cost-outside-");

  const moved = world();
  main(moved, [msg("m1", 1)]);
  const target = path.join(outside, "run");
  fs.renameSync(moved.folder, target);
  fs.symlinkSync(target, moved.folder);
  assert.equal(call(moved).status, 1);
  assert.deepEqual(fs.readdirSync(target), ["since.txt"]);

  const named = world();
  main(named, [msg("m1", 1)]);
  const victim = path.join(outside, "victim.json");
  fs.writeFileSync(victim, "kept");
  fs.symlinkSync(victim, path.join(named.folder, RECORD));
  assert.equal(call(named).status, 1);
  assert.equal(fs.readFileSync(victim, "utf8"), "kept");
});

test("the time estimate is the same before and after a feeder record", () => {
  const w = world();
  main(w, [msg("m1", 1_000_000)]);
  const now = Date.parse("2026-12-03T12:00:00Z");
  for (const [i, minutes] of [10, 20, 30].entries()) {
    const run = path.join(w.root, ".milestone-config", ".runtime", "driver", `milestone-${i + 1}-x`);
    fs.mkdirSync(run, { recursive: true });
    const until = new Date(Date.parse(SINCE) + minutes * 60_000).toISOString().replace(".000Z", "Z");
    fs.writeFileSync(path.join(run, "cost-a.json"), JSON.stringify({ since: SINCE, until, shipped: 1 }));
  }
  const before = estimate(w.root, 4, now);
  assert.equal(typeof before, "string");
  assert.equal(call(w).status, 0);
  assert.equal(Object.hasOwn(readRecord(w), "shipped"), false);
  assert.equal(estimate(w.root, 4, now), before);
});

test("the script run in its own process prints one line", () => {
  const w = world();
  main(w, [msg("m1", 1_000_000)]);
  const r = spawnSync(process.execPath, [COST, "--repo", w.root, "--run", RUN], { encoding: "utf8", env: { ...process.env, ...w.env } });
  assert.equal(r.status, 0, r.stderr);
  const line = JSON.parse(r.stdout);
  assert.equal(r.stdout, `${JSON.stringify(line)}\n`);
  assert.equal(line.file, path.join(w.folder, RECORD));
});
