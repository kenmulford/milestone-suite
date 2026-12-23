"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { repoPool, isolateGit } = require("./helpers/repo.js");
const { tempPool } = require("./helpers/temp.js");
const { spansOf, readText } = require("./helpers/skill-lines.js");
const { table } = require("../scripts/contracts.js");
const { timeOf } = require("../contracts/cost.js");

isolateGit();

const ROOT = path.resolve(__dirname, "..");
const driver = require("../plugins/milestone-driver/scripts/cost.js");
const feeder = require("../plugins/milestone-feeder/scripts/cost.js");
const RUN_END = readText(path.join(ROOT, "plugins", "milestone-driver", "skills", "solve-milestone", "references", "run-end.md"));
const PLUGINS = ["milestone-driver", "milestone-feeder"];
const FEEDER_RUN = "20261203T100040Z";
const DRIVER_RUN = "milestone-6-cost";
const newRepo = repoPool();
const newTemp = tempPool();

const msg = (id, at, input, model = "claude-opus-5-6") => ({ type: "assistant", timestamp: at, message: { id, model, usage: { input_tokens: input, output_tokens: 1 } } });

function world() {
  const repo = newRepo();
  const config = newTemp("cost-record-");
  const projects = path.join(config, "projects", "-sample");
  fs.mkdirSync(projects, { recursive: true });
  const folder = path.join(repo.root, ".milestone-config", ".runtime", "feeder", FEEDER_RUN);
  fs.mkdirSync(folder, { recursive: true });
  return { root: repo.root, projects, folder, env: { CLAUDE_CODE_SESSION_ID: "s-1", CLAUDE_CONFIG_DIR: config } };
}

const transcript = (w, lines) => fs.writeFileSync(path.join(w.projects, "s-1.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n"));

function planRecord(w, since, now) {
  fs.writeFileSync(path.join(w.folder, "since.txt"), since);
  const r = feeder.execute(["--repo", w.root, "--run", FEEDER_RUN], { env: w.env, now });
  assert.equal(r.status, 0, r.stdout);
  const line = JSON.parse(r.stdout);
  return { line, record: JSON.parse(fs.readFileSync(line.file, "utf8")) };
}

function driverRecord(w, since, now) {
  const r = driver.execute(["--repo", w.root, "--run", DRIVER_RUN, "--since", since], { env: w.env, now });
  assert.equal(r.status, 0, r.stdout);
  const line = JSON.parse(r.stdout);
  return { line, record: JSON.parse(fs.readFileSync(line.file, "utf8")) };
}

test("the copier table gives both plugins the counting rules and the rates, each copy equal to its source", () => {
  for (const file of ["cost.js", "prices.json"]) {
    assert.deepEqual(table[file], PLUGINS);
    for (const plugin of PLUGINS) {
      assert.deepEqual(fs.readFileSync(path.join(ROOT, "plugins", plugin, "contracts", file)), fs.readFileSync(path.join(ROOT, "contracts", file)), `${plugin}/${file}`);
    }
  }
  for (const plugin of PLUGINS) {
    assert.equal(fs.existsSync(path.join(ROOT, "plugins", plugin, "scripts", "prices.json")), false, `${plugin} holds its own rates`);
    assert.ok(readText(path.join(ROOT, "plugins", plugin, "scripts", "cost.js")).includes('require("../contracts/cost.js")'), plugin);
  }
});

test("timeOf returns the epoch milliseconds of a real YYYY-MM-DDTHH:MM:SSZ time and NaN for anything else", () => {
  assert.equal(timeOf("2026-12-20T11:00:00Z"), Date.UTC(2026, 11, 20, 11));
  const bad = [
    undefined,
    null,
    1,
    "2026-12-20T11:00:00.000Z",
    "2026-12-20T11:00:00",
    "2026-12-20T12:00:00+00:00",
    " 2026-12-20T11:00:00Z",
    "2026-12-20T12:00:00Z\n",
    "2026-12-20",
    "2026-02-30T11:00:00Z",
    "2026-12-20T24:00:00Z",
  ];
  for (const value of bad) assert.ok(Number.isNaN(timeOf(value)), JSON.stringify(value));
});

test("the driver and the feeder price one transcript alike", () => {
  const w = world();
  transcript(w, [
    msg("a", "2026-12-03T10:00:01Z", 1234),
    msg("a", "2026-12-03T10:00:02Z", 9999),
    msg("h", "2026-12-03T10:00:03Z", 100_001, "claude-haiku-5-5"),
    msg("u", "2026-12-03T10:00:04Z", 5, "claude-sample-1"),
  ]);
  const now = () => Date.parse("2026-12-03T11:00:00Z");
  const plan = planRecord(w, "2026-12-03T10:00:00Z", now);
  const run = driverRecord(w, "2026-12-03T10:00:00Z", now);
  assert.deepEqual(plan.record, run.record);
  assert.equal(path.basename(plan.line.file), path.basename(run.line.file));
});

test("a session with a planning window and then a driver window counts no message in both records", () => {
  const w = world();
  const planned = [msg("p1", "2026-12-03T10:00:01Z", 1), msg("p2", "2026-12-03T10:04:00Z", 10)];
  transcript(w, planned);
  const plan = planRecord(w, "2026-12-03T10:00:00Z", () => Date.parse("2026-12-03T10:05:00Z"));
  // The driver stamps its start after create, which runs after the plan record is written.
  transcript(w, [...planned, msg("d1", "2026-12-03T10:06:01Z", 100), msg("d2", "2026-12-03T10:07:00Z", 1000), msg("d3", "2026-12-03T10:08:00Z", 10_000)]);
  const run = driverRecord(w, "2026-12-03T10:06:00Z", () => Date.parse("2026-12-03T10:30:00Z"));
  assert.deepEqual([plan.record.models[0].messages, plan.record.models[0].input], [2, 11]);
  assert.deepEqual([run.record.models[0].messages, run.record.models[0].input], [3, 11_100]);
  assert.ok(Date.parse(plan.record.until) < Date.parse(run.record.since));
});

test("the feeder's Cost, Unpriced and skipped lines are in the wording of run-end.md", () => {
  const templates = spansOf(RUN_END).filter((s) => /^(Cost|Unpriced)/.test(s));
  const [full, partial, unpriced] = templates;
  const fill = (template, values) => template.replace(/<([A-Za-z]+)>/g, (whole, name) => values[name] ?? assert.fail(`no value for ${whole}`));
  const valuesOf = ({ line, record }) => ({
    totalUsd: line.totalUsd.toFixed(2),
    mainUsd: line.mainUsd.toFixed(2),
    asOf: record.prices.asOf,
    file: line.file,
    models: line.unpriced.join(", "),
  });

  const w = world();
  transcript(w, [msg("a", "2026-12-03T10:00:01Z", 1_234_567)]);
  const whole = planRecord(w, "2026-12-03T10:00:00Z");
  assert.deepEqual(whole.line.lines, [fill(full, valuesOf(whole))]);

  transcript(w, [msg("a", "2026-12-03T10:00:01Z", 1_234_567), msg("u", "2026-12-03T10:00:02Z", 1, "claude-sample-1")]);
  const short = planRecord(w, "2026-12-03T10:00:00Z");
  assert.deepEqual(short.line.lines, [fill(partial, valuesOf(short)), fill(unpriced, valuesOf(short))]);

  assert.ok(RUN_END.includes("`Cost record skipped: <line>`"));
  const failed = feeder.execute(["--repo", w.root, "--run", "20261203T100041Z"], { env: w.env });
  const line = JSON.parse(failed.stdout);
  assert.deepEqual(line.lines, [`Cost record skipped: ${line.stop}`]);
});
