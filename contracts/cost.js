"use strict";

// The counting rules of a cost record, beside its rates in prices.json, so the driver's record of a run and the feeder's record of a planning run price a session's transcripts alike.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PRICES_FILE = path.join(__dirname, "prices.json");
const PROMPT = ["input", "cacheWrite5m", "cacheWrite1h", "cacheRead"];
const RATES = [...PROMPT, "output"];
// The id enters a path, so nothing that names a folder or leaves one may pass.
const SESSION = /^[A-Za-z0-9-]+$/;
// Windows has no O_NOFOLLOW; there the lstat before each open is the only check.
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

class CostError extends Error {}

// The time is read back through the formatter, because Date.parse rolls 30 February over to March and reads T24:00:00Z as the next day.
function timeOf(value) {
  if (typeof value !== "string" || !STAMP.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isNaN(ms) || new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") !== value ? NaN : ms;
}

// A value read from a file or a path is data and may hold line breaks, so a message never carries one.
const oneLine = (text) => String(text).replace(/[\p{Cc}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, 300);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const formatTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const byName = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
const count = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

// ---- the files

// {bytes, mode} of a regular file, or null when it is missing. The file is never followed when it is a link, and any other failure is a `Fail` that names `what`. The driver's shared/files.js hands this on, so there is one reader.
function readPlain(file, what, Fail) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
  if (!st.isFile()) throw new Fail(`${what} is not a regular file`);
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
    try {
      return { bytes: fs.readFileSync(fd), mode: st.mode & 0o777 };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    // The file went between the lstat and the open.
    if (err.code === "ENOENT") return null;
    throw new Fail(`${what} cannot be read: ${oneLine(err.message)}`);
  }
}

// The text of a file as readPlain reads it, or null when it is missing.
function readRegular(file, what) {
  const read = readPlain(file, what, CostError);
  return read === null ? null : read.bytes.toString("utf8");
}

const hasRates = (v) => isObject(v) && RATES.every((r) => Number.isFinite(v[r]) && v[r] >= 0);
const soundModel = (m) => hasRates(m) && (!Object.hasOwn(m, "longPrompt") || (hasRates(m.longPrompt) && Number.isInteger(m.longPrompt.above) && m.longPrompt.above > 0));

function loadPrices() {
  let prices;
  try {
    prices = JSON.parse(fs.readFileSync(PRICES_FILE, "utf8"));
  } catch (err) {
    throw new CostError(`prices.json cannot be read: ${oneLine(err.message)}`);
  }
  const sound =
    isObject(prices) &&
    typeof prices.source === "string" &&
    typeof prices.asOf === "string" &&
    isObject(prices.models) &&
    Object.values(prices.models).every(soundModel);
  if (!sound) throw new CostError("prices.json holds no source, asOf and models of five rates");
  return prices;
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") return [];
    throw new CostError(`${oneLine(dir)} cannot be listed: ${oneLine(err.message)}`);
  }
}

// A link is neither a file nor a folder here, because Dirent reports what the entry is and not what it points to.
const names = (dir, kind, re) =>
  listDir(dir)
    .filter((e) => (kind === "dir" ? e.isDirectory() : e.isFile()) && re.test(e.name))
    .map((e) => e.name)
    .sort();

function isFile(file) {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
}

function sessionPath(projects, sid) {
  const found = names(projects, "dir", /./)
    .map((slug) => path.join(projects, slug))
    .filter((dir) => isFile(path.join(dir, `${sid}.jsonl`)));
  if (found.length !== 1) throw new CostError(`${found.length} transcripts named ${sid}.jsonl under ${oneLine(projects)}, and one is needed`);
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
    const text = readRegular(metaFile, "meta file");
    const type = text === null ? undefined : JSON.parse(text).agentType;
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
    const read = readRegular(file, path.basename(file));
    if (read === null) throw new CostError(`${path.basename(file)} cannot be read: it is gone`);
    const group = agent === null ? "main" : agentTypeOf(agent);
    for (const text of read.split("\n")) {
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

// ---- the record

// The record of this session's messages from `since`, a time that timeOf accepts.
function priceSession({ since, env = process.env, home, now = Date.now }) {
  const sid = env.CLAUDE_CODE_SESSION_ID;
  if (typeof sid !== "string" || !SESSION.test(sid)) throw new CostError("CLAUDE_CODE_SESSION_ID must be set and hold only letters, digits and -");
  const configDir = typeof env.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR !== "" ? env.CLAUDE_CONFIG_DIR : path.join(home ?? os.homedir(), ".claude");
  const slugDir = sessionPath(path.join(configDir, "projects"), sid);
  const prices = loadPrices();

  const until = formatTime(now());
  const priced = price(collect(transcriptFiles(slugDir, sid), timeOf(since)), prices);
  return {
    since,
    until,
    session: sid,
    prices: { source: prices.source, asOf: prices.asOf },
    models: priced.models,
    agents: priced.agents,
    totalUsd: priced.totalUsd,
    unpriced: priced.unpriced,
  };
}

// Writes cost-<stamp>.json of the record into `folder`, a folder the caller has checked, and returns its path.
function writeRecord(folder, record) {
  const file = path.join(folder, `cost-${record.since.replace(/[-:]/g, "")}.json`);
  try {
    // A link at the name would take the write to its target.
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new CostError(`${path.basename(file)} must not be a link`);
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  } catch (err) {
    if (err instanceof CostError) throw err;
    throw new CostError(`${path.basename(file)} could not be written: ${err.code ?? oneLine(err.message)}`);
  }
  return file;
}

function resultOf(file, record) {
  const main = record.agents.find((a) => a.agent === "main");
  return { ok: true, file, totalUsd: record.totalUsd, mainUsd: main === undefined ? 0 : main.usd, unpriced: record.unpriced.map((u) => u.model) };
}

module.exports = { CostError, formatTime, timeOf, readPlain, readRegular, priceSession, writeRecord, resultOf };
