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
const PRICES_FILE = path.resolve(__dirname, "..", "contracts", "prices.json");
const { execute } = require(COST);
const POSIX = { skip: process.platform === "win32" && "needs a mode or a link" };
const RUN = "milestone-6-cost";
const SINCE = "2026-12-03T10:00:00Z";
const STAMP_FILE = "cost-20261203T100000Z.json";
const newRepo = repoPool();
const newTemp = tempPool();
const PRICES = JSON.parse(fs.readFileSync(PRICES_FILE, "utf8"));

// ---- fixtures

const msg = (id, model, timestamp, usage) => ({ type: "assistant", timestamp, message: { id, model, role: "assistant", content: [], usage } });

// `cache_creation: undefined` in `extra` drops the key from the JSON, which is a transcript with no 5m and 1h split.
const use = ({ input = 0, w5 = 0, w1 = 0, read = 0, output = 0, ...extra } = {}) => ({
  input_tokens: input,
  cache_creation_input_tokens: w5 + w1,
  cache_read_input_tokens: read,
  output_tokens: output,
  cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 },
  speed: "standard",
  inference_geo: "global",
  ...extra,
});

// What the five counts cost at the rates of prices.json, worked out apart from the script.
function dollars(model, c) {
  const p = PRICES.models[model];
  return ((c.input ?? 0) * p.input + (c.w5 ?? 0) * p.cacheWrite5m + (c.w1 ?? 0) * p.cacheWrite1h + (c.read ?? 0) * p.cacheRead + (c.output ?? 0) * p.output) / 1e6;
}

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

function world() {
  const repo = newRepo();
  const config = newTemp("cost-config-");
  const projects = path.join(config, "projects", "-sample");
  fs.mkdirSync(projects, { recursive: true });
  repo.git(["switch", "-c", RUN]);
  return {
    repo,
    root: repo.root,
    config,
    projects,
    env: { CLAUDE_CODE_SESSION_ID: "s-1", CLAUDE_CONFIG_DIR: config },
    folder: path.join(repo.root, ".milestone-config", ".runtime", "driver", RUN),
  };
}

function put(w, rel, lines) {
  const file = path.join(w.projects, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
  return file;
}

const main = (w, lines, sid = "s-1") => put(w, `${sid}.jsonl`, lines);

// An agent file beside its meta file, which holds the agentType only.
function agent(w, where, name, agentType, lines) {
  put(w, `s-1/subagents/${where}agent-${name}.jsonl`, lines);
  put(w, `s-1/subagents/${where}agent-${name}.meta.json`, [{ agentType }]);
}

function call(w, over = {}, options = {}) {
  const flags = { repo: w.root, run: RUN, since: SINCE, ...over };
  const argv = [];
  for (const [k, v] of Object.entries(flags)) if (v !== undefined) argv.push(`--${k}`, v);
  const r = execute(argv, { env: w.env, ...options });
  assert.equal(r.stderr, "");
  assert.equal(r.stdout.split("\n").filter(Boolean).length, 1, r.stdout);
  return { status: r.status, line: JSON.parse(r.stdout) };
}

const record = (r) => {
  assert.equal(r.status, 0, JSON.stringify(r));
  return JSON.parse(fs.readFileSync(r.line.file, "utf8"));
};

const rowOf = (rows, key, name) => rows.find((r) => r[key] === name);

// ---- prices.json

test("prices.json holds the source, the date and the rates of the six models", () => {
  assert.deepEqual(PRICES, {
    source: "https://platform.claude.com/docs/en/about-claude/pricing",
    asOf: "2026-12-21",
    models: {
      "claude-fable-5-2": { input: 8, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 },
      "claude-haiku-5-5": { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5, longPrompt: { above: 100000, input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 } },
      "claude-opus-5-5": { input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 },
      "claude-opus-5-6": { input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 },
      "claude-sonnet-5-5": { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
      "claude-sonnet-5-6": { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
    },
  });
});

// ---- --start

test("--start prints the current UTC time without milliseconds and reads nothing", () => {
  const r = execute(["--start"], { env: {} });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.match(r.stdout, /^\{"ok":true,"since":"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"\}\n$/);
  const fixed = execute(["--start"], { env: {}, now: () => Date.parse("2026-12-03T10:15:30.987Z") });
  assert.equal(fixed.stdout, '{"ok":true,"since":"2026-12-03T10:15:30Z"}\n');
});

test("--start is the only argument of its mode", () => {
  for (const argv of [["--start", "--repo", "x"], ["--repo", "x", "--start"], ["--start", "now"], ["--start", "--start"], ["--start=1"]]) {
    const r = execute(argv, { env: {} });
    assert.equal(r.status, 2, argv.join(" "));
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["error"]);
  }
});

test("--start run in its own process prints the same line", () => {
  const r = spawnSync(process.execPath, [COST, "--start"], { encoding: "utf8", env: {} });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\{"ok":true,"since":"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"\}\n$/);
});

// ---- the count

test("one message id over three lines counts once with the counts of the first line and the largest output", () => {
  const w = world();
  main(w, [
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:01.000Z", use({ input: 1000, w5: 2000, w1: 3000, read: 4000, output: 5 })),
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:02.000Z", use({ input: 7, w5: 7, w1: 7, read: 7, output: 300 })),
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:03.000Z", use({ input: 7, w5: 7, w1: 7, read: 7, output: 200 })),
  ]);
  const rec = record(call(w));
  assert.deepEqual(rec.models, [
    {
      model: "claude-sonnet-5-5",
      messages: 1,
      input: 1000,
      cacheWrite5m: 2000,
      cacheWrite1h: 3000,
      cacheRead: 4000,
      output: 300,
      usd: rec.models[0].usd,
    },
  ]);
  close(rec.models[0].usd, dollars("claude-sonnet-5-5", { input: 1000, w5: 2000, w1: 3000, read: 4000, output: 300 }));
  close(rec.totalUsd, rec.models[0].usd);
});

test("a message id seen in two files counts once, by the first line read", () => {
  const w = world();
  main(w, [msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:01.000Z", use({ input: 100, output: 10 }))]);
  agent(w, "", "a1", "sample-worker", [msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:02.000Z", use({ input: 900, output: 90 }))]);
  const rec = record(call(w));
  assert.equal(rec.models[0].messages, 1);
  assert.equal(rec.models[0].input, 100);
  assert.equal(rec.models[0].output, 90);
  assert.deepEqual(rec.agents.map((a) => a.agent), ["main"]);
});

test("a line is compared with --since as an instant, so a line 500 ms after it counts and a line 1 ms before it does not", () => {
  const w = world();
  main(w, [
    msg("before", "claude-sonnet-5-5", "2026-12-03T09:59:59.999Z", use({ input: 111 })),
    msg("at", "claude-sonnet-5-5", "2026-12-03T10:00:00.000Z", use({ input: 1 })),
    msg("after", "claude-sonnet-5-5", "2026-12-03T10:00:00.500Z", use({ input: 20 })),
  ]);
  const rec = record(call(w));
  assert.equal(rec.models[0].messages, 2);
  assert.equal(rec.models[0].input, 21);
});

test("5m and 1h cache writes are priced apart, and with no cache_creation all of the write counts as 5m", () => {
  const w = world();
  main(w, [
    msg("split", "claude-opus-5-5", "2026-12-03T10:00:01Z", use({ w5: 1_000_000, w1: 2_000_000 })),
    msg("whole", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ w5: 3_000_000, cache_creation: undefined })),
  ]);
  const rec = record(call(w));
  const opus = rowOf(rec.models, "model", "claude-opus-5-5");
  assert.equal(opus.cacheWrite5m, 1_000_000);
  assert.equal(opus.cacheWrite1h, 2_000_000);
  close(opus.usd, 1 * PRICES.models["claude-opus-5-5"].cacheWrite5m + 2 * PRICES.models["claude-opus-5-5"].cacheWrite1h);
  const sonnet = rowOf(rec.models, "model", "claude-sonnet-5-5");
  assert.equal(sonnet.cacheWrite5m, 3_000_000);
  assert.equal(sonnet.cacheWrite1h, 0);
  close(sonnet.usd, 3 * PRICES.models["claude-sonnet-5-5"].cacheWrite5m);
});

test("a message of four zero counts is left out before the model check, so a synthetic one is neither priced nor unpriced", () => {
  const w = world();
  main(w, [
    msg("syn", "<synthetic>", "2026-12-03T10:00:01Z", use()),
    msg("zero-opus", "claude-opus-5-5", "2026-12-03T10:00:02Z", use()),
  ]);
  const r = call(w);
  const rec = record(r);
  assert.deepEqual(rec.models, []);
  assert.deepEqual(rec.unpriced, []);
  assert.deepEqual(r.line.unpriced, []);
});

test("fast mode, inference_geo us and an unknown model go to unpriced with their counts and no dollars", () => {
  const w = world();
  main(w, [
    msg("ok", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10, output: 5 })),
    msg("fast", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ input: 1, w5: 2, w1: 3, read: 4, output: 5, speed: "fast" })),
    msg("us", "claude-opus-5-5", "2026-12-03T10:00:03Z", use({ input: 6, output: 7, inference_geo: "us" })),
    msg("sample", "claude-sample-1", "2026-12-03T10:00:04Z", use({ input: 8, read: 9 })),
    msg("sample2", "claude-sample-1", "2026-12-03T10:00:05Z", use({ input: 8, read: 9 })),
    msg("bare", "claude-opus-5-5", "2026-12-03T10:00:06Z", { input_tokens: 4, output_tokens: 1 }),
  ]);
  const r = call(w);
  const rec = record(r);
  assert.deepEqual(rec.unpriced, [
    { model: "claude-opus-5-5", messages: 1, input: 6, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 7 },
    { model: "claude-sample-1", messages: 2, input: 16, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 18, output: 0 },
    { model: "claude-sonnet-5-5", messages: 1, input: 1, cacheWrite5m: 2, cacheWrite1h: 3, cacheRead: 4, output: 5 },
  ]);
  assert.deepEqual(r.line.unpriced, ["claude-opus-5-5", "claude-sample-1", "claude-sonnet-5-5"]);
  // A line with no speed and no inference_geo is priced.
  assert.deepEqual(rec.models.map((m) => [m.model, m.messages]), [["claude-opus-5-5", 1], ["claude-sonnet-5-5", 1]]);
  close(rec.totalUsd, dollars("claude-sonnet-5-5", { input: 10, output: 5 }) + dollars("claude-opus-5-5", { input: 4, output: 1 }));
});

test("an Opus 5.6 and a Sonnet 5.6 message are priced at their rates and neither is unpriced", () => {
  const w = world();
  const counts = { input: 1_000_000, w5: 1_000_000, w1: 1_000_000, read: 1_000_000, output: 1_000_000 };
  main(w, [
    msg("o", "claude-opus-5-6", "2026-12-03T10:00:01Z", use(counts)),
    msg("s", "claude-sonnet-5-6", "2026-12-03T10:00:02Z", use(counts)),
  ]);
  const r = call(w);
  const rec = record(r);
  close(rowOf(rec.models, "model", "claude-opus-5-6").usd, 4 + 5 + 8 + 0.2 + 20);
  close(rowOf(rec.models, "model", "claude-sonnet-5-6").usd, 2 + 2.5 + 4 + 0.1 + 10);
  close(rec.totalUsd, 37.2 + 18.6);
  assert.deepEqual(rec.unpriced, []);
  assert.deepEqual(r.line.unpriced, []);
});

// The Haiku 5.5 rates of each tier, worked out apart from prices.json so a wrong rate there fails.
const SHORT_HAIKU = { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5 };
const LONG_HAIKU = { input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 };
const haikuUsd = (rates, c) => ((c.input ?? 0) * rates.input + (c.w5 ?? 0) * rates.cacheWrite5m + (c.w1 ?? 0) * rates.cacheWrite1h + (c.read ?? 0) * rates.cacheRead + (c.output ?? 0) * rates.output) / 1e6;

// One run of Haiku 5.5 messages in an agent file, so the dollars are checked in the model row, the agent and the total.
function haikuRun(...counts) {
  const w = world();
  main(w, []);
  agent(w, "", "a1", "sample-worker", counts.map((c, i) => msg(`h${i}`, "claude-haiku-5-5", "2026-12-03T10:00:01Z", use(c))));
  const r = call(w);
  return { line: r.line, rec: record(r) };
}

function pricedAt({ line, rec }, usd) {
  assert.deepEqual(rec.models.map((m) => m.model), ["claude-haiku-5-5"]);
  close(rec.models[0].usd, usd);
  assert.deepEqual(rec.agents.map((a) => a.agent), ["sample-worker"]);
  close(rec.agents[0].usd, usd);
  close(rec.totalUsd, usd);
  assert.deepEqual(rec.unpriced, []);
  assert.deepEqual(line.unpriced, []);
}

test("a Haiku 5.5 prompt of 100,000 tokens is priced at the lower rates, whatever its output", () => {
  const counts = { input: 100_000, output: 1_000_000 };
  pricedAt(haikuRun(counts), haikuUsd(SHORT_HAIKU, counts));
});

test("a Haiku 5.5 prompt of 100,001 tokens has all of its counts, output included, priced at the longPrompt rates", () => {
  const counts = { input: 100_001, output: 1_000_000 };
  pricedAt(haikuRun(counts), haikuUsd(LONG_HAIKU, counts));
});

test("a Haiku 5.5 prompt that passes 100,000 only through its cache counts is priced at the longPrompt rates", () => {
  const counts = { input: 1, w5: 40_000, w1: 30_000, read: 30_000, output: 1000 };
  pricedAt(haikuRun(counts), haikuUsd(LONG_HAIKU, counts));
});

test("two Haiku 5.5 messages of 100,000 prompt tokens are each priced at the lower rates, because each is judged alone", () => {
  const counts = { input: 100_000, output: 10 };
  pricedAt(haikuRun(counts, counts), 2 * haikuUsd(SHORT_HAIKU, counts));
});

test("Haiku 5.5 messages of both tiers share one row that sums their dollars, with the keys unchanged", () => {
  const short = { input: 2000, read: 3000, output: 400 };
  const long = { input: 2000, read: 200_000, output: 400 };
  const run = haikuRun(short, long);
  pricedAt(run, haikuUsd(SHORT_HAIKU, short) + haikuUsd(LONG_HAIKU, long));
  const [haiku] = run.rec.models;
  assert.deepEqual(Object.keys(haiku), ["model", "messages", "input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output", "usd"]);
  assert.deepEqual([haiku.messages, haiku.input, haiku.cacheRead, haiku.output], [2, 4000, 203_000, 800]);
  assert.deepEqual(Object.keys(run.rec), ["since", "until", "session", "prices", "models", "agents", "totalUsd", "unpriced"]);
  assert.deepEqual(Object.keys(run.line), ["ok", "file", "totalUsd", "mainUsd", "unpriced"]);
});

test("a Haiku 5.5 message in fast mode or with inference_geo us stays unpriced at either prompt length", () => {
  const w = world();
  main(w, [
    msg("ok", "claude-haiku-5-5", "2026-12-03T10:00:01Z", use({ input: 10 })),
    msg("fast-short", "claude-haiku-5-5", "2026-12-03T10:00:02Z", use({ input: 1, speed: "fast" })),
    msg("fast-long", "claude-haiku-5-5", "2026-12-03T10:00:03Z", use({ input: 100_001, speed: "fast" })),
    msg("us-short", "claude-haiku-5-5", "2026-12-03T10:00:04Z", use({ input: 2, inference_geo: "us" })),
    msg("us-long", "claude-haiku-5-5", "2026-12-03T10:00:05Z", use({ input: 100_002, inference_geo: "us" })),
  ]);
  const rec = record(call(w));
  assert.deepEqual(rec.unpriced, [{ model: "claude-haiku-5-5", messages: 4, input: 200_006, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }]);
  close(rec.totalUsd, haikuUsd(SHORT_HAIKU, { input: 10 }));
});

// The rates are read from the plugin's own contracts folder, so an edited prices.json needs a copy of the plugin.
test("a longPrompt that is no object, has no positive whole above or lacks a rate of 0 or more stops with no record", () => {
  const copy = newTemp("cost-plugin-");
  for (const part of ["scripts", "hooks", "contracts"]) fs.cpSync(path.resolve(__dirname, "..", part), path.join(copy, part), { recursive: true });
  const copied = require(path.join(copy, "scripts", "cost.js"));
  const w = world();
  main(w, [msg("a", "claude-haiku-5-5", "2026-12-03T10:00:01Z", use({ input: 100_001 }))]);
  // `text` is the JSON of longPrompt as written, because JSON.stringify cannot write a number that reads back as Infinity.
  const runWith = (text) => {
    const models = { ...PRICES.models, "claude-haiku-5-5": { ...SHORT_HAIKU, longPrompt: "LONG" } };
    fs.writeFileSync(path.join(copy, "contracts", "prices.json"), JSON.stringify({ ...PRICES, models }).replace('"LONG"', () => text));
    const r = copied.execute(["--repo", w.root, "--run", RUN, "--since", SINCE], { env: w.env });
    return { status: r.status, line: JSON.parse(r.stdout) };
  };

  const good = { above: 100_000, ...LONG_HAIKU };
  const rates = Object.keys(LONG_HAIKU);
  const without = (key) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
  const bad = [
    ...[null, true, 100_000, "long", []].map((v) => JSON.stringify(v)),
    ...["above", ...rates].map((key) => JSON.stringify(without(key))),
    ...[0, -1, 1.5, "100000", null].map((above) => JSON.stringify({ ...good, above })),
    ...rates.flatMap((key) => [-1, "1", null].map((v) => JSON.stringify({ ...good, [key]: v }))),
    JSON.stringify(good).replace('"above":100000', '"above":1e400'),
    JSON.stringify(good).replace('"output":2.5', '"output":1e400'),
  ];
  for (const text of bad) {
    const r = runWith(text);
    assert.equal(r.status, 1, text);
    assert.deepEqual(r.line, { stop: "prices.json holds no source, asOf and models of five rates" }, text);
    assert.equal(fs.existsSync(w.folder), false, text);
  }

  const free = runWith(JSON.stringify({ above: 1, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }));
  assert.equal(record(free).totalUsd, 0);
  close(record(runWith(JSON.stringify(good))).totalUsd, haikuUsd(LONG_HAIKU, { input: 100_001 }));
});

test("the model is matched exactly against the keys of prices.json", () => {
  const w = world();
  main(w, [
    msg("a", "Claude-Sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 1 })),
    msg("b", "claude-sonnet-5-5-20261203", "2026-12-03T10:00:02Z", use({ input: 1 })),
    msg("c", "constructor", "2026-12-03T10:00:03Z", use({ input: 1 })),
    msg("d", "__proto__", "2026-12-03T10:00:04Z", use({ input: 1 })),
  ]);
  const rec = record(call(w));
  assert.deepEqual(rec.models, []);
  assert.deepEqual(rec.unpriced.map((u) => u.model), ["Claude-Sonnet-5-5", "__proto__", "claude-sonnet-5-5-20261203", "constructor"]);
});

test("a line that is not valid JSON is skipped and a line that is not an assistant line is ignored", () => {
  const w = world();
  main(w, [
    "not json at all",
    { type: "user", timestamp: "2026-12-03T10:00:01Z", message: { role: "user", content: "hi" } },
    { type: "assistant", timestamp: "2026-12-03T10:00:01Z", message: { id: "no-usage", model: "claude-sonnet-5-5" } },
    { type: "assistant", message: { id: "no-time", model: "claude-sonnet-5-5", usage: use({ input: 5 }) } },
    { type: "assistant", timestamp: "later", message: { id: "bad-time", model: "claude-sonnet-5-5", usage: use({ input: 5 }) } },
    "[1,2]",
    "null",
    msg("ok", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ input: 3 })),
    '{"type":"assistant","timestamp":"2026-12-03T10:00:03Z","message":{"id":"cut',
  ]);
  const rec = record(call(w));
  assert.equal(rec.models.length, 1);
  assert.equal(rec.models[0].messages, 1);
  assert.equal(rec.models[0].input, 3);
});

// ---- the groups

test("agents group by main and by the agentType beside each agent file, and an agent type that runs several times is one entry", () => {
  const w = world();
  main(w, [msg("m", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 100, output: 10 }))]);
  agent(w, "", "a1", "sample-worker", [msg("w1", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ input: 200 }))]);
  agent(w, "", "a2", "sample-worker", [msg("w2", "claude-sonnet-5-5", "2026-12-03T10:00:03Z", use({ input: 300 }))]);
  agent(w, "workflows/wf_1/", "w1", "sample-reviewer", [msg("r1", "claude-opus-5-5", "2026-12-03T10:00:04Z", use({ input: 400 }))]);
  agent(w, "workflows/wf_2/", "w9", "sample-worker", [msg("w3", "claude-sonnet-5-5", "2026-12-03T10:00:05Z", use({ input: 500 }))]);
  const r = call(w);
  const rec = record(r);
  assert.deepEqual(rec.agents.map((a) => a.agent), ["main", "sample-reviewer", "sample-worker"]);
  for (const a of rec.agents) assert.deepEqual(Object.keys(a), ["agent", "usd"]);
  close(rowOf(rec.agents, "agent", "main").usd, dollars("claude-sonnet-5-5", { input: 100, output: 10 }));
  close(rowOf(rec.agents, "agent", "sample-reviewer").usd, dollars("claude-opus-5-5", { input: 400 }));
  close(rowOf(rec.agents, "agent", "sample-worker").usd, dollars("claude-sonnet-5-5", { input: 1000 }));
  close(r.line.mainUsd, dollars("claude-sonnet-5-5", { input: 100, output: 10 }));
});

test("an agent file whose meta file is missing or has no agentType is grouped as unknown", () => {
  const w = world();
  main(w, []);
  put(w, "s-1/subagents/agent-x1.jsonl", [msg("x1", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 1 }))]);
  put(w, "s-1/subagents/agent-x2.jsonl", [msg("x2", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ input: 1 }))]);
  put(w, "s-1/subagents/agent-x2.meta.json", ["{}"]);
  const rec = record(call(w));
  assert.deepEqual(rec.agents.map((a) => a.agent), ["unknown"]);
  assert.equal(rec.models[0].messages, 2);
});

test("a main transcript with no priced line gives mainUsd 0", () => {
  const w = world();
  main(w, [msg("syn", "<synthetic>", "2026-12-03T10:00:01Z", use())]);
  agent(w, "", "a1", "sample-worker", [msg("w1", "claude-sonnet-5-5", "2026-12-03T10:00:02Z", use({ input: 10 }))]);
  const r = call(w);
  assert.equal(r.line.mainUsd, 0);
  assert.ok(r.line.totalUsd > 0);
});

// ---- the record

test("on the fixture of session s-1 the total is the hand count and the record holds every field", () => {
  const w = world();
  main(w, [
    msg("m0", "claude-opus-5-5", "2026-12-03T09:59:59.999Z", use({ input: 9_999_999 })),
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:00.500Z", use({ input: 1000, w5: 2000, w1: 3000, read: 4000, output: 5 })),
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:01.000Z", use({ input: 1000, w5: 2000, w1: 3000, read: 4000, output: 300 })),
    msg("m1", "claude-sonnet-5-5", "2026-12-03T10:00:02.000Z", use({ input: 1000, w5: 2000, w1: 3000, read: 4000, output: 200 })),
    msg("syn", "<synthetic>", "2026-12-03T10:00:03Z", use()),
    msg("mo", "claude-opus-5-5", "2026-12-03T10:00:04Z", use({ input: 500, w5: 100, w1: 200, read: 300, output: 400 })),
    "not json",
  ]);
  agent(w, "", "a1", "sample-worker", [
    msg("ma1", "claude-sonnet-5-5", "2026-12-03T10:00:05Z", use({ input: 100, read: 50, output: 25 })),
    msg("mf", "claude-sonnet-5-5", "2026-12-03T10:00:06Z", use({ input: 10, w5: 20, w1: 30, read: 40, output: 50, speed: "fast" })),
  ]);
  agent(w, "", "a2", "sample-worker", [
    msg("ma2", "claude-sonnet-5-5", "2026-12-03T10:00:07Z", use({ input: 200, output: 75 })),
    msg("mu", "claude-sample-1", "2026-12-03T10:00:08Z", use({ input: 11, output: 12 })),
  ]);
  agent(w, "workflows/wf_1/", "w1", "sample-reviewer", [msg("mw", "claude-fable-5-2", "2026-12-03T10:00:09Z", use({ input: 300, w5: 400, w1: 500, read: 600, output: 700 }))]);

  const before = Date.now();
  const r = call(w);
  const after = Date.now();
  assert.equal(r.status, 0, JSON.stringify(r));

  const sonnet = { input: 1000 + 100 + 200, w5: 2000, w1: 3000, read: 4000 + 50, output: 300 + 25 + 75 };
  const opus = { input: 500, w5: 100, w1: 200, read: 300, output: 400 };
  const fable = { input: 300, w5: 400, w1: 500, read: 600, output: 700 };
  const total = dollars("claude-sonnet-5-5", sonnet) + dollars("claude-opus-5-5", opus) + dollars("claude-fable-5-2", fable);
  const mainUsd = dollars("claude-sonnet-5-5", { input: 1000, w5: 2000, w1: 3000, read: 4000, output: 300 }) + dollars("claude-opus-5-5", opus);

  assert.deepEqual(Object.keys(r.line), ["ok", "file", "totalUsd", "mainUsd", "unpriced"]);
  assert.equal(r.line.ok, true);
  assert.equal(r.line.file, path.join(w.folder, STAMP_FILE));
  close(r.line.totalUsd, total);
  close(r.line.mainUsd, mainUsd);
  assert.deepEqual(r.line.unpriced, ["claude-sample-1", "claude-sonnet-5-5"]);

  const rec =JSON.parse(fs.readFileSync(r.line.file, "utf8"));
  assert.deepEqual(Object.keys(rec), ["since", "until", "session", "prices", "models", "agents", "totalUsd", "unpriced"]);
  assert.equal(rec.since, SINCE);
  assert.match(rec.until, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(Date.parse(rec.until) >= Math.floor(before / 1000) * 1000 && Date.parse(rec.until) <= after);
  assert.equal(rec.session, "s-1");
  assert.deepEqual(rec.prices, { source: PRICES.source, asOf: PRICES.asOf });
  assert.deepEqual(rec.models.map((m) => m.model), ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"]);
  for (const m of rec.models) assert.deepEqual(Object.keys(m), ["model", "messages", "input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output", "usd"]);
  const s = rowOf(rec.models, "model", "claude-sonnet-5-5");
  assert.deepEqual([s.messages, s.input, s.cacheWrite5m, s.cacheWrite1h, s.cacheRead, s.output], [3, 1300, 2000, 3000, 4050, 400]);
  close(s.usd, dollars("claude-sonnet-5-5", sonnet));
  close(rowOf(rec.models, "model", "claude-opus-5-5").usd, dollars("claude-opus-5-5", opus));
  close(rowOf(rec.models, "model", "claude-fable-5-2").usd, dollars("claude-fable-5-2", fable));
  close(rec.totalUsd, total);
  close(
    rec.models.reduce((sum, m) => sum + m.usd, 0),
    rec.totalUsd,
  );
  assert.deepEqual(rec.agents.map((a) => a.agent), ["main", "sample-reviewer", "sample-worker"]);
  assert.deepEqual(rec.unpriced, [
    { model: "claude-sample-1", messages: 1, input: 11, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 12 },
    { model: "claude-sonnet-5-5", messages: 1, input: 10, cacheWrite5m: 20, cacheWrite1h: 30, cacheRead: 40, output: 50 },
  ]);
});

test("a --since later than every line writes an empty record", () => {
  const w = world();
  main(w, [msg("m", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const r = call(w, { since: "2026-12-03T10:00:02Z" });
  assert.equal(r.status, 0);
  assert.deepEqual({ ...r.line, file: undefined }, { ok: true, file: undefined, totalUsd: 0, mainUsd: 0, unpriced: [] });
  const rec = JSON.parse(fs.readFileSync(r.line.file, "utf8"));
  assert.deepEqual([rec.models, rec.agents, rec.unpriced, rec.totalUsd], [[], [], [], 0]);
});

test("two --since values write two files and a repeated one replaces its own", () => {
  const w = world();
  main(w, [
    msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 })),
    msg("b", "claude-sonnet-5-5", "2026-12-03T11:00:01Z", use({ input: 20 })),
  ]);
  const first = call(w, { since: "2026-12-03T10:00:00Z" });
  const second = call(w, { since: "2026-12-03T11:00:00Z" });
  assert.equal(path.basename(first.line.file), "cost-20261203T100000Z.json");
  assert.equal(path.basename(second.line.file), "cost-20261203T110000Z.json");
  assert.deepEqual(fs.readdirSync(w.folder).sort(), ["cost-20261203T100000Z.json", "cost-20261203T110000Z.json"]);
  assert.equal(record(first).models[0].input, 30);
  assert.equal(record(second).models[0].input, 20);
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 99 }))]);
  const again = call(w, { since: "2026-12-03T10:00:00Z" });
  assert.equal(again.line.file, first.line.file);
  assert.equal(record(again).models[0].input, 99);
  assert.equal(fs.readdirSync(w.folder).length, 2);
  assert.deepEqual(fs.readdirSync(w.folder).filter((n) => n.endsWith(".tmp")), []);
});

test("a run branch with a slash writes into the folder named by folderName", () => {
  const w = world();
  w.repo.git(["switch", "-c", "issue/7-sample"]);
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const r = call(w, { run: "issue/7-sample" });
  assert.equal(r.status, 0);
  assert.equal(path.dirname(r.line.file), path.join(w.root, ".milestone-config", ".runtime", "driver", "issue-7-sample"));
});

// ---- the session and the projects folder

test("with CLAUDE_CONFIG_DIR unset the projects folder is .claude/projects under the home folder", () => {
  const w = world();
  const home = newTemp("cost-home-");
  fs.mkdirSync(path.join(home, ".claude", "projects", "-sample"), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "projects", "-sample", "s-1.jsonl"), JSON.stringify(msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))));
  const r = call(w, {}, { env: { CLAUDE_CODE_SESSION_ID: "s-1" }, home });
  assert.equal(record(r).models[0].input, 10);
});

test("zero or two transcripts of the session exit 1 naming the count", () => {
  const w = world();
  const none = call(w);
  assert.equal(none.status, 1);
  assert.deepEqual(Object.keys(none.line), ["stop"]);
  assert.match(none.line.stop, /\b0\b/);
  fs.mkdirSync(path.join(w.config, "projects", "-other"));
  main(w, []);
  put({ projects: path.join(w.config, "projects", "-other") }, "s-1.jsonl", []);
  const two = call(w);
  assert.equal(two.status, 1);
  assert.match(two.line.stop, /\b2\b/);
  assert.equal(fs.existsSync(w.folder), false);
});

test("a session id that is unset or holds anything but letters, digits and - exits 1 before any path is built", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  for (const sid of [undefined, "", "..", "../s-1", "s-1/../s-1", "s 1", "s_1", "s-1\n", "s-1.jsonl", "é"]) {
    const env = { CLAUDE_CONFIG_DIR: w.config };
    if (sid !== undefined) env.CLAUDE_CODE_SESSION_ID = sid;
    const r = call(w, {}, { env });
    assert.equal(r.status, 1, JSON.stringify(sid));
    assert.deepEqual(Object.keys(r.line), ["stop"]);
    assert.ok(!/[\r\n]/.test(r.line.stop));
  }
  assert.equal(fs.existsSync(w.folder), false);
});

test("a transcript that cannot be read and a run folder that is refused exit 1", POSIX, () => {
  const w = world();
  const file = main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    fs.chmodSync(file, 0o000);
    const r = call(w);
    fs.chmodSync(file, 0o644);
    assert.equal(r.status, 1);
    assert.match(r.line.stop, /s-1\.jsonl/);
  }
  const tracked = path.join(w.root, ".milestone-config", ".runtime", "tracked.txt");
  fs.mkdirSync(path.dirname(tracked), { recursive: true });
  fs.writeFileSync(tracked, "x\n");
  w.repo.git(["add", "-f", ".milestone-config/.runtime/tracked.txt"]);
  const refused = call(w);
  assert.equal(refused.status, 1);
  assert.match(refused.line.stop, /tracked/);
});

// ---- usage errors

test("a --since that is not YYYY-MM-DDTHH:MM:SSZ or names no real UTC date exits 2", () => {
  const w = world();
  main(w, []);
  const bad = ["2026-12-03", "2026-12-03T10:00:00", "2026-12-03T10:00:00.000Z", "2026-12-03T10:00:00+00:00", "2026-12-03 10:00:00Z", " 2026-12-03T10:00:00Z", "2026-12-03T10:00:00Z\n", "2026-02-30T10:00:00Z", "2026-13-01T10:00:00Z", "2026-12-03T24:00:00Z", "2026-12-03T10:60:00Z", "2026-12-03T10:00:60Z", "2027-02-29T00:00:00Z", "26-12-03T10:00:00Z", "yesterday"];
  for (const since of bad) {
    const r = call(w, { since });
    assert.equal(r.status, 2, JSON.stringify(since));
    assert.deepEqual(Object.keys(r.line), ["error"]);
    assert.ok(!/[\r\n]/.test(r.line.error));
  }
  assert.equal(call(w, { since: "2028-02-29T00:00:00Z" }).status, 0);
});

// ---- --shipped

test("--shipped writes its count as a JSON number after unpriced, and 0 is written as 0", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const three = call(w, { shipped: "3" });
  assert.equal(three.status, 0, JSON.stringify(three));
  const rec = JSON.parse(fs.readFileSync(three.line.file, "utf8"));
  assert.deepEqual(Object.keys(rec), ["since", "until", "session", "prices", "models", "agents", "totalUsd", "unpriced", "shipped"]);
  assert.strictEqual(rec.shipped, 3);
  assert.match(fs.readFileSync(three.line.file, "utf8"), /"unpriced": \[\],\n {2}"shipped": 3\n\}\n$/);
  const zero = call(w, { shipped: "0" });
  assert.strictEqual(record(zero).shipped, 0);
  const equals = execute(["--repo", w.root, "--run", RUN, "--since", SINCE, "--shipped=7"], { env: w.env });
  assert.equal(equals.status, 0, equals.stdout);
  assert.strictEqual(JSON.parse(fs.readFileSync(JSON.parse(equals.stdout).file, "utf8")).shipped, 7);
  const big = call(w, { shipped: "9007199254740991" });
  assert.strictEqual(record(big).shipped, 9007199254740991);
});

test("the printed line of a run with --shipped keeps the keys ok, file, totalUsd, mainUsd and unpriced", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const withFlag = call(w, { shipped: "2" });
  assert.deepEqual(Object.keys(withFlag.line), ["ok", "file", "totalUsd", "mainUsd", "unpriced"]);
  assert.equal(withFlag.line.file, path.join(w.folder, STAMP_FILE));
});

test("a run without --shipped writes a record with no shipped key and the keys of earlier records in their order", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const r = call(w);
  const rec = record(r);
  assert.deepEqual(Object.keys(rec), ["since", "until", "session", "prices", "models", "agents", "totalUsd", "unpriced"]);
  assert.equal(Object.hasOwn(rec, "shipped"), false);
  assert.deepEqual(Object.keys(r.line), ["ok", "file", "totalUsd", "mainUsd", "unpriced"]);
});

test("a --shipped that is not 0 or plain digits forming a safe integer exits 2 with one error line and writes no file", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 10 }))]);
  const bad = ["-1", "1.5", "1e3", "01", "00", "+1", " 1", "1 ", "1\n", "abc", "", "0x10", "-0", "٣", "9007199254740992", "9007199254740993", "99999999999999999999"];
  for (const shipped of bad) {
    const r = call(w, { shipped });
    assert.equal(r.status, 2, JSON.stringify(shipped));
    assert.deepEqual(Object.keys(r.line), ["error"], JSON.stringify(shipped));
    assert.ok(!/[\r\n]/.test(r.line.error), JSON.stringify(shipped));
    assert.match(r.line.error, /^--shipped must be /);
  }
  const given = execute(["--repo", w.root, "--run", RUN, "--since", SINCE, "--shipped"], { env: w.env });
  assert.equal(given.status, 2);
  const twice = execute(["--repo", w.root, "--run", RUN, "--since", SINCE, "--shipped", "1", "--shipped", "2"], { env: w.env });
  assert.equal(twice.status, 2);
  assert.equal(fs.existsSync(w.folder), false);
});

test("--start with --shipped exits 2, because --start takes no other argument", () => {
  for (const argv of [["--start", "--shipped", "3"], ["--shipped", "3", "--start"], ["--start", "--shipped=3"]]) {
    const r = execute(argv, { env: {} });
    assert.equal(r.status, 2, argv.join(" "));
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)), ["error"]);
  }
});

test("a missing or unknown flag, a --run that is not a run branch name and a --repo that is no top folder exit 2", () => {
  const w = world();
  main(w, []);
  const sub = path.join(w.root, "sub");
  fs.mkdirSync(sub);
  const bad = [
    call(w, { repo: undefined }),
    call(w, { run: undefined }),
    call(w, { since: undefined }),
    call(w, { bogus: "1" }),
    call(w, { run: "main" }),
    call(w, { run: "milestone-0-x" }),
    call(w, { run: "milestone-6-x/../y" }),
    call(w, { run: "milestone-6-X" }),
    call(w, { repo: sub }),
    call(w, { repo: path.join(w.root, "missing") }),
  ];
  for (const r of bad) {
    assert.equal(r.status, 2, JSON.stringify(r));
    assert.deepEqual(Object.keys(r.line), ["error"]);
    assert.ok(!/[\r\n]/.test(r.line.error));
  }
  assert.equal(fs.existsSync(w.folder), false);
});

// ---- the process

test("a script run in its own process prints the same line", () => {
  const w = world();
  main(w, [msg("a", "claude-sonnet-5-5", "2026-12-03T10:00:01Z", use({ input: 1_000_000 }))]);
  const r = spawnSync(process.execPath, [COST, "--repo", w.root, "--run", RUN, "--since", SINCE], { encoding: "utf8", env: { ...process.env, ...w.env } });
  assert.equal(r.status, 0, r.stderr);
  const line = JSON.parse(r.stdout);
  assert.equal(r.stdout, `${JSON.stringify(line)}\n`);
  assert.equal(line.file, path.join(w.folder, STAMP_FILE));
  close(line.totalUsd, PRICES.models["claude-sonnet-5-5"].input);
});
