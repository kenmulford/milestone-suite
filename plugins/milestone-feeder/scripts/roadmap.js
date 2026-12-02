"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { slug } = require("../contracts/slug.js");

const USAGE =
  "usage: roadmap parse <manifest> | roadmap render <input.json> [--out <file> | --out-dir <dir>] | roadmap path <goal line>";
const ARROW = ` ${String.fromCharCode(0x2192)} `;
const BOM = String.fromCharCode(0xfeff);
const PENDING = "pending";
const TOP = "# Milestone roadmap:";
const FOOTER =
  "This roadmap manifest is the cross-milestone build artifact. It records which milestones to plan and in what order, plus the full original brief, and not each milestone's issue bodies or Wave order, which `plan` writes into that milestone's own `.milestone-feeder/plan-<slug>.md`. `plan` wrote no GitHub state.";

const H = {
  brief: "## Original brief",
  endBrief: "## End original brief",
  milestones: "## Milestones (in build order)",
};
const L = {
  source: "Source brief:",
  confirmed: "Confirmed: yes",
  order: "Build order:",
  parentTitle: "Parent title:",
  parentIntro: "Parent intro:",
  parentIssue: "Parent issue (GitHub):",
};
const FIELD = {
  title: "- Title:",
  briefSlice: "- Brief slice:",
  position: "- Build-order position:",
  planFile: "- Plan file:",
  rationale: "- Change-rationale:",
};
const MILESTONE_HEADING = /^### (\d+)\. (.+)$/;

class RoadmapError extends Error {
  constructor(message) {
    super(message);
    this.name = "RoadmapError";
  }
}

const fail = (message) => new RoadmapError(message);
const fold = (text) => text.replace(/\\/g, "/");
const lf = (text) => text.replace(/\r\n/g, "\n");
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// A free-text field is its lines, each with its newline, so an empty field and a single blank line stay apart.
const toLines = (text) =>
  text === "" ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
const fromLines = (lines) => lines.map((l) => `${l}\n`).join("");

// Every check runs before the first write, and each message names the key that parse prints.
function normalize(data) {
  if (!isObject(data)) throw fail("input must be a JSON object");
  const line = (value, name) => {
    if (typeof value !== "string" || value.trim() === "")
      throw fail(`${name} must be a non-empty string`);
    if (/[\r\n]/.test(value)) throw fail(`${name} must hold no line break`);
    return value;
  };
  const model = { source: line(data.source, "source") };
  if (typeof data.brief !== "string" || data.brief.trim() === "")
    throw fail("brief must be a non-empty string");
  model.brief = lf(data.brief);
  if (toLines(model.brief).includes(H.endBrief))
    throw fail(`brief must not hold the line ${H.endBrief}, because parse would end the brief there`);

  if (!Array.isArray(data.milestones) || data.milestones.length === 0)
    throw fail("milestones must be an array of at least one entry");
  const many = data.milestones.length >= 2;
  for (const key of ["parentTitle", "parentIntro"]) {
    if (data[key] === undefined || data[key] === null) {
      if (many) throw fail(`${key} is required when milestones holds two or more entries, because deploy matches by exact title`);
    } else {
      model[key] = line(data[key], key);
    }
  }
  if (data.parentIssue !== undefined && data.parentIssue !== null) {
    if (!Number.isInteger(data.parentIssue) || data.parentIssue < 1)
      throw fail("parentIssue must be a positive integer");
    model.parentIssue = data.parentIssue;
  }

  model.milestones = data.milestones.map((m, i) => {
    const at = `milestones[${i}]`;
    if (!isObject(m)) throw fail(`${at} must be an object`);
    if (!Number.isInteger(m.position)) throw fail(`${at}.position must be an integer`);
    return {
      name: line(m.name, `${at}.name`),
      title: line(m.title ?? PENDING, `${at}.title`),
      position: m.position,
      briefSlice: line(m.briefSlice, `${at}.briefSlice`),
      planFile: fold(line(m.planFile ?? PENDING, `${at}.planFile`)),
      rationale: line(m.rationale, `${at}.rationale`),
    };
  });
  const positions = model.milestones.map((m) => m.position).sort((a, b) => a - b);
  if (!positions.every((p, i) => p === i + 1))
    throw fail(`milestones position values must run 1 to ${positions.length} with no gap or repeat`);
  const seen = new Set();
  model.milestones.forEach((m, i) => {
    if (seen.has(m.name)) throw fail(`milestones[${i}].name repeats ${JSON.stringify(m.name)}, and each name must be unique`);
    seen.add(m.name);
  });

  for (const key of ["slug", "slugSource"]) {
    if (data[key] === undefined || data[key] === null) continue;
    if (typeof data[key] !== "string") throw fail(`${key} must be a string`);
    model[key] = data[key];
  }
  return model;
}

function renderManifest(model) {
  const ordered = [...model.milestones].sort((a, b) => a.position - b.position);
  const out = [
    `${TOP} ${model.parentTitle ?? ordered[0].name}`,
    "",
    `${L.source} ${model.source}`,
    L.confirmed,
    `${L.order} ${ordered.map((m) => m.name).join(ARROW)}`,
  ];
  if (model.parentTitle !== undefined) out.push(`${L.parentTitle} ${model.parentTitle}`);
  if (model.parentIntro !== undefined) out.push(`${L.parentIntro} ${model.parentIntro}`);
  if (model.parentIssue !== undefined) out.push(`${L.parentIssue} #${model.parentIssue}`);
  out.push("", H.brief, ...toLines(model.brief), H.endBrief, "", H.milestones, "");
  for (const m of ordered) {
    out.push(
      `### ${m.position}. ${m.name}`,
      `${FIELD.title} ${m.title}`,
      `${FIELD.briefSlice} ${m.briefSlice}`,
      `${FIELD.position} ${m.position}`,
      `${FIELD.planFile} ${m.planFile}`,
      `${FIELD.rationale} ${m.rationale}`,
      "",
    );
  }
  out.push("---", FOOTER);
  return `${out.join("\n")}\n`;
}

function parseManifest(source, file) {
  const lines = lf(source.startsWith(BOM) ? source.slice(1) : source).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const goal = lines[0] !== undefined && lines[0].startsWith(`${TOP} `) ? lines[0].slice(TOP.length + 1) : "";
  if (goal === "") throw fail(`missing header line ${TOP}`);

  const need = (heading, from) => {
    const at = from === -1 ? -1 : lines.indexOf(heading, from);
    if (at === -1) throw fail(`missing heading ${heading}`);
    return at;
  };
  const brief = need(H.brief, 1);
  const endBrief = need(H.endBrief, brief + 1);
  const milestones = need(H.milestones, endBrief + 1);

  const header = (label) => {
    for (let i = 1; i < brief; i++) {
      if (lines[i].startsWith(`${label} `)) return lines[i].slice(label.length + 1);
    }
    return undefined;
  };
  const required = (label) => {
    const value = header(label);
    if (value === undefined) throw fail(`missing header line ${label}`);
    return value;
  };
  const out = {};
  const stem = /^roadmap-(.+)\.md$/.exec(path.basename(file));
  try {
    out.slug = stem ? stem[1] : slug(goal);
  } catch {
    // A goal with no ASCII letter or digit has no slug, so the key stays out.
  }
  out.source = required(L.source);
  if (!lines.slice(1, brief).includes(L.confirmed)) throw fail(`missing header line ${L.confirmed}`);
  required(L.order);
  out.brief = fromLines(lines.slice(brief + 1, endBrief));
  const parentTitle = header(L.parentTitle);
  const parentIntro = header(L.parentIntro);
  if (parentTitle !== undefined) out.parentTitle = parentTitle;
  if (parentIntro !== undefined) out.parentIntro = parentIntro;
  const issue = header(L.parentIssue);
  if (issue !== undefined) {
    const m = /^#([1-9]\d*)$/.exec(issue);
    if (m === null) throw fail(`malformed header line ${L.parentIssue} ${issue}`);
    out.parentIssue = Number(m[1]);
  }

  let end = lines.length;
  const tail = lines.slice(-3);
  if (lines.length - 3 > milestones && tail[0] === "" && tail[1] === "---" && tail[2] === FOOTER)
    end = lines.length - 3;
  const starts = [];
  for (let i = milestones + 1; i < end; i++) if (lines[i].startsWith("### ")) starts.push(i);
  const preambleEnd = starts.length > 0 ? starts[0] : end;
  if (lines.slice(milestones + 1, preambleEnd).some((l) => l !== ""))
    throw fail(`text before the first milestone heading under ${H.milestones}`);

  out.milestones = starts.map((start, i) => {
    const m = MILESTONE_HEADING.exec(lines[start]);
    if (m === null) throw fail(`malformed milestone heading: ${lines[start]}`);
    const [, number, name] = m;
    const at = `### ${number}. ${name}`;
    const found = {};
    for (const text of lines.slice(start + 1, i + 1 < starts.length ? starts[i + 1] : end)) {
      if (text === "") continue;
      const key = Object.keys(FIELD).find((k) => text === FIELD[k] || text.startsWith(`${FIELD[k]} `));
      if (key === undefined) throw fail(`unexpected line under ${at}: ${text}`);
      if (found[key] !== undefined) throw fail(`repeated field ${FIELD[key]} under ${at}`);
      found[key] = text.slice(FIELD[key].length + 1);
    }
    for (const key of ["briefSlice", "position", "rationale"]) {
      if (found[key] === undefined) throw fail(`missing field ${FIELD[key]} in ${at}`);
    }
    if (found.planFile === undefined) throw fail(`missing field ${FIELD.planFile} in ${at}`);
    if (found.position !== number)
      throw fail(`the position of ${at} does not match its ${FIELD.position} line`);
    return {
      name,
      title: found.title === undefined || found.title === "" ? PENDING : found.title,
      position: Number(number),
      briefSlice: found.briefSlice,
      planFile: fold(found.planFile === "" ? PENDING : found.planFile),
      rationale: found.rationale,
    };
  });
  normalize(out);
  return out;
}

function writeAtomic(target, text) {
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { flag: "wx" });
    fs.renameSync(tmp, target);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // The temporary file was never created.
    }
    throw fail(`cannot write ${fold(target)}`);
  }
}

// The folder holds a .gitignore of * before its first write, so a manifest never dirties the checkout.
function ensureFolder(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(dir, ".gitignore");
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n", { flag: "wx" });
  } catch (err) {
    if (!err || err.code !== "EEXIST") throw fail(`cannot write ${fold(dir)}`);
  }
}

function readText(file, what) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    throw fail(`cannot read ${what} ${fold(file)}`);
  }
}

function slugOf(text) {
  try {
    return slug(text);
  } catch (err) {
    throw fail(err.message);
  }
}

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (sub !== "parse" && sub !== "render" && sub !== "path") throw fail(USAGE);
  const positional = [];
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--out" || arg === "--out-dir") {
      const value = rest[++i];
      if (sub !== "render" || opts[arg] !== undefined || typeof value !== "string" || value === "")
        throw fail(USAGE);
      opts[arg] = value;
    } else if (arg.startsWith("--")) {
      throw fail(USAGE);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 1) throw fail(USAGE);
  if (opts["--out"] !== undefined && opts["--out-dir"] !== undefined)
    throw fail("--out and --out-dir cannot be used together");
  return { sub, arg: positional[0], out: opts["--out"], outDir: opts["--out-dir"] };
}

function run(argv) {
  const { sub, arg, out, outDir } = parseArgs(argv);
  if (sub === "path") {
    process.stdout.write(`.milestone-feeder/roadmap-${slugOf(arg)}.md\n`);
    return;
  }
  if (sub === "parse") {
    process.stdout.write(`${JSON.stringify(parseManifest(readText(arg, "manifest"), arg))}\n`);
    return;
  }
  let data;
  try {
    data = JSON.parse(readText(arg, "input").replace(new RegExp(`^${BOM}`), ""));
  } catch (err) {
    if (err instanceof RoadmapError) throw err;
    throw fail(`input is not valid JSON: ${fold(arg)}`);
  }
  const model = normalize(data);
  const text = renderManifest(model);
  if (out === undefined && outDir === undefined) {
    process.stdout.write(text);
    return;
  }
  let target = out;
  if (target === undefined) {
    const source = model.slugSource ?? model.slug;
    if (source === undefined) throw fail("render --out-dir needs slugSource or slug in the input");
    target = path.join(outDir, `roadmap-${slugOf(source)}.md`);
  }
  ensureFolder(path.dirname(target));
  writeAtomic(target, text);
  if (outDir !== undefined) process.stdout.write(`${fold(target)}\n`);
}

function main(argv) {
  try {
    run(argv);
  } catch (err) {
    if (!(err instanceof RoadmapError)) throw err;
    process.stderr.write(`roadmap: ${err.message}\n`);
    process.exitCode = 2;
  }
}

module.exports = { parseManifest, renderManifest, normalize };

if (require.main === module) main(process.argv.slice(2));
