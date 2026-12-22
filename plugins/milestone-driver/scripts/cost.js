"use strict";

// cost.js --start
// cost.js --repo <dir> --run <branch> --since <YYYY-MM-DDTHH:MM:SSZ> [--shipped <n>]
// The first prints the time a run starts. The second prices this session's transcripts from that time and writes cost-<stamp>.json in the run folder, with `shipped` as the last key when the flag is given.
// stdout is one JSON line. {"ok", ...} is a result (exit 0), {"stop"} a refusal (exit 1) and {"error"} a usage problem (exit 2). It reads no profile, so it never exits 3.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { RUN_BRANCH } = require("./engine/state.js");
const { oneLine, isObject } = require("./shared/text.js");
const { readPlain, lstatOrNull } = require("./shared/files.js");
const { folderName, ensureRunFolder } = require("./shared/run-folder.js");
const { UsageError, StopError, statusOf, resolveRepo, parseFlags } = require("./shared/cli.js");

const FLAGS = ["repo", "run", "since", "shipped"];
const PRICES_FILE = path.join(__dirname, "prices.json");
const PROMPT = ["input", "cacheWrite5m", "cacheWrite1h", "cacheRead"];
const RATES = [...PROMPT, "output"];
const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SHIPPED = /^(0|[1-9]\d*)$/;
// The id enters a path, so nothing that names a folder or leaves one may pass.
const SESSION = /^[A-Za-z0-9-]+$/;

const formatTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const byName = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
const count = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

// ---- arguments and files

// The value is read back through the formatter, because Date.parse rolls 30 February over to March and reads T24:00:00Z as the next day.
function parseSince(value) {
  const ms = SINCE.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms) || formatTime(ms) !== value) throw new UsageError("--since must be a real UTC time as YYYY-MM-DDTHH:MM:SSZ");
  return ms;
}

// The record holds a JSON number, so a count that Number cannot hold exactly is refused and not rounded.
function parseShipped(value) {
  const n = SHIPPED.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n)) throw new UsageError("--shipped must be 0 or plain digits with no leading zero, as a whole number up to 9007199254740991");
  return n;
}

const hasRates = (v) => isObject(v) && RATES.every((r) => Number.isFinite(v[r]) && v[r] >= 0);
const soundModel = (m) => hasRates(m) && (!Object.hasOwn(m, "longPrompt") || (hasRates(m.longPrompt) && Number.isInteger(m.longPrompt.above) && m.longPrompt.above > 0));

function loadPrices() {
  let prices;
  try {
    prices = JSON.parse(fs.readFileSync(PRICES_FILE, "utf8"));
  } catch (err) {
    throw new StopError(`prices.json cannot be read: ${oneLine(err.message)}`);
  }
  const sound =
    isObject(prices) &&
    typeof prices.source === "string" &&
    typeof prices.asOf === "string" &&
    isObject(prices.models) &&
    Object.values(prices.models).every(soundModel);
  if (!sound) throw new StopError("prices.json holds no source, asOf and models of five rates");
  return prices;
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return [];
    throw new StopError(`${oneLine(dir)} cannot be listed: ${oneLine(err.message)}`);
  }
}

// A link is neither a file nor a folder here, because Dirent reports what the entry is and not what it points to.
const names = (dir, kind, re) =>
  listDir(dir)
    .filter((e) => (kind === "dir" ? e.isDirectory() : e.isFile()) && re.test(e.name))
    .map((e) => e.name)
    .sort();

function sessionPath(projects, sid) {
  const found = [];
  for (const slug of names(projects, "dir", /./)) {
    const st = lstatOrNull(path.join(projects, slug, `${sid}.jsonl`));
    if (st !== null && st.isFile()) found.push(path.join(projects, slug));
  }
  if (found.length !== 1) throw new StopError(`${found.length} transcripts named ${sid}.jsonl under ${oneLine(projects)}, and one is needed`);
  return found[0];
}

// The main transcript first, then the agent files by name, so the first line read of a message id is the same on every run.
function transcriptFiles(slugDir, sid) {
  const files = [{ file: path.join(slugDir, `${sid}.jsonl`), agent: null }];
  const subagents = path.join(slugDir, sid, "subagents");
  const folders = [subagents, ...names(path.join(subagents, "workflows"), "dir", /./).map((n) => path.join(subagents, "workflows", n))];
  for (const folder of folders) {
    for (const name of names(folder, "file", /^agent-.+\.jsonl$/)) files.push({ file: path.join(folder, name), agent: path.join(folder, name.replace(/\.jsonl$/, ".meta.json")) });
  }
  return files;
}

// The meta file gives the agentType only; its model is an alias or absent.
function agentTypeOf(metaFile) {
  try {
    const read = readPlain(metaFile, "meta file", StopError);
    const type = read === null ? undefined : JSON.parse(read.bytes.toString("utf8")).agentType;
    return typeof type === "string" && type !== "" ? type : "unknown";
  } catch {
    return "unknown";
  }
}

// ---- the lines

// The fields of an assistant line, or null for any other line or one before `sinceMs`.
function assistantOf(line, sinceMs) {
  if (!isObject(line) || typeof line.timestamp !== "string") return null;
  const m = line.message;
  if (!isObject(m) || typeof m.id !== "string" || m.id === "" || typeof m.model !== "string" || m.model === "" || !isObject(m.usage)) return null;
  const at = Date.parse(line.timestamp);
  if (Number.isNaN(at) || at < sinceMs) return null;
  const u = m.usage;
  const cc = u.cache_creation;
  const [cacheWrite5m, cacheWrite1h] = isObject(cc) ? [count(cc.ephemeral_5m_input_tokens), count(cc.ephemeral_1h_input_tokens)] : [count(u.cache_creation_input_tokens), 0];
  return {
    id: m.id,
    model: m.model,
    speed: u.speed,
    geo: u.inference_geo,
    input: count(u.input_tokens),
    cacheWrite5m,
    cacheWrite1h,
    cacheRead: count(u.cache_read_input_tokens),
    output: count(u.output_tokens),
  };
}

// Each content block of a message is its own line with the same usage, so a message counts once: the counts come from the first line read and the output is the largest of its lines.
function collect(files, sinceMs) {
  const messages = new Map();
  for (const { file, agent } of files) {
    const read = readPlain(file, path.basename(file), StopError);
    if (read === null) throw new StopError(`${path.basename(file)} cannot be read: it is gone`);
    const group = agent === null ? "main" : agentTypeOf(agent);
    for (const text of read.bytes.toString("utf8").split("\n")) {
      let line;
      try {
        line = JSON.parse(text);
      } catch {
        // The last line of a live transcript can be partial.
        continue;
      }
      const m = assistantOf(line, sinceMs);
      if (m === null) continue;
      const seen = messages.get(m.id);
      if (seen === undefined) messages.set(m.id, { ...m, agent: group });
      else seen.output = Math.max(seen.output, m.output);
    }
  }
  return [...messages.values()];
}

// ---- the price

const tally = (model) => ({ model, messages: 0, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 });

function row(map, m, extra) {
  if (!map.has(m.model)) map.set(m.model, { ...tally(m.model), ...extra });
  const r = map.get(m.model);
  r.messages += 1;
  for (const k of RATES) r[k] += m[k];
  return r;
}

const dollarsOf = (m, rates) => RATES.reduce((sum, k) => sum + (m[k] * rates[k]) / 1_000_000, 0);

// The tier is chosen per message and never from the summed counts of a row, because the price depends on the length of one prompt.
function ratesOf(m, model) {
  const long = model.longPrompt;
  return long !== undefined && PROMPT.reduce((sum, k) => sum + m[k], 0) > long.above ? long : model;
}

function price(messages, prices) {
  const models = new Map();
  const unpriced = new Map();
  const agents = new Map();
  for (const m of messages) {
    // A <synthetic> message holds four zero counts and costs nothing, so it is left out before the model is looked up.
    if (RATES.every((k) => m[k] === 0)) continue;
    const known = Object.hasOwn(prices.models, m.model);
    const standard = (m.speed == null || m.speed === "standard") && (m.geo == null || m.geo === "global");
    if (!known || !standard) {
      row(unpriced, m);
      continue;
    }
    const r = row(models, m, { usd: 0 });
    const usd = dollarsOf(m, ratesOf(m, prices.models[m.model]));
    r.usd += usd;
    agents.set(m.agent, (agents.get(m.agent) ?? 0) + usd);
  }
  const sortedModels = [...models.values()].sort(byName("model"));
  return {
    models: sortedModels,
    agents: [...agents].map(([agent, usd]) => ({ agent, usd })).sort(byName("agent")),
    unpriced: [...unpriced.values()].sort(byName("model")),
    totalUsd: sortedModels.reduce((sum, r) => sum + r.usd, 0),
  };
}

// ---- entry

function dispatch(argv, options) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  if (argv.includes("--start")) {
    if (argv.length !== 1) throw new UsageError("--start takes no other argument");
    return { ok: true, since: formatTime(now()) };
  }

  const flags = parseFlags(argv, FLAGS);
  if (typeof flags.run !== "string" || !RUN_BRANCH.test(flags.run)) throw new UsageError("--run must be a run branch name");
  if (typeof flags.since !== "string") throw new UsageError("--since <YYYY-MM-DDTHH:MM:SSZ> is required");
  const sinceMs = parseSince(flags.since);
  const shipped = Object.hasOwn(flags, "shipped") ? parseShipped(flags.shipped) : undefined;
  const repo = resolveRepo(flags.repo);

  const sid = env.CLAUDE_CODE_SESSION_ID;
  if (typeof sid !== "string" || !SESSION.test(sid)) throw new StopError("CLAUDE_CODE_SESSION_ID must be set and hold only letters, digits and -");
  const configDir = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR !== "" ? env.CLAUDE_CONFIG_DIR : path.join(options.home ?? os.homedir(), ".claude");
  const slugDir = sessionPath(path.join(configDir, "projects"), sid);
  const prices = loadPrices();

  const until = formatTime(now());
  const priced = price(collect(transcriptFiles(slugDir, sid), sinceMs), prices);
  const record = {
    since: flags.since,
    until,
    session: sid,
    prices: { source: prices.source, asOf: prices.asOf },
    models: priced.models,
    agents: priced.agents,
    totalUsd: priced.totalUsd,
    unpriced: priced.unpriced,
  };
  // Records of earlier runs have no `shipped`, so a run without the flag adds none.
  if (shipped !== undefined) record.shipped = shipped;

  const folder = ensureRunFolder(repo, folderName(flags.run), (message) => new StopError(message));
  const file = path.join(folder, `cost-${flags.since.replace(/[-:]/g, "")}.json`);
  try {
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  } catch (err) {
    throw new StopError(`${path.basename(file)} could not be written: ${err.code ?? oneLine(err.message)}`);
  }
  const main = priced.agents.find((a) => a.agent === "main");
  return { ok: true, file, totalUsd: priced.totalUsd, mainUsd: main === undefined ? 0 : main.usd, unpriced: priced.unpriced.map((u) => u.model) };
}

// Exit 0 is a result, 1 a stop and 2 a usage error.
function execute(argv, options = {}) {
  let result;
  try {
    result = dispatch(argv, options);
  } catch (err) {
    if (err instanceof UsageError) result = { error: err.message };
    else if (err instanceof StopError) result = { stop: err.message };
    else result = { stop: `cost failed: ${oneLine(err && err.message)}` };
  }
  return { status: statusOf(result), stdout: `${JSON.stringify(result)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout } = execute(argv);
  process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
