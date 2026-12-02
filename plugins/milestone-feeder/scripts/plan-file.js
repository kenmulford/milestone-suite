"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { slug } = require("../contracts/slug.js");

const USAGE =
  "usage: plan-file parse <file> | plan-file render <input.json> [--out <file> | --out-dir <dir>]";
const TAG = /^#[A-Za-z0-9_-]+$/;
const ISSUE_HEADING = /^### (#[A-Za-z0-9_-]+) - (.*)$/;
const GROUP = /^(.*) {3}\[([^[\]]*)\]$/;
const IMPLIED = "implied - review / trim / augment";
const PARKED = "parked - needs product input";
const DROPPED = /^dropped - depends on parked [^[\]\r\n]+$/;
const FOOTER =
  "This plan file is the build artifact. Run `/milestone-feeder:create` to deploy it to GitHub (it ensures the labels, creates-or-adopts the milestone by the exact title above, opens each surviving issue, rewrites the slug references to real issue numbers, and patches the milestone description with the Wave order). `plan` wrote no GitHub state.";
const NEEDS_DIR_NAME = ".milestone-feeder";

const H = {
  brief: "## Original brief",
  endBrief: "## End original brief",
  waves: "## Milestone description (Wave order)",
  issues: "## Issues",
  advisory: "## Multi-milestone advisory",
  grounding: "## Project-docs grounding",
  needs: "## Needs human input",
};
const L = {
  title: "Milestone title (exact):",
  provenance: "Version provenance:",
  source: "Source brief:",
  number: "Milestone number (GitHub):",
};

class PlanFileError extends Error {
  constructor(message, raw = false) {
    super(message);
    this.name = "PlanFileError";
    this.raw = raw;
  }
}

const fail = (message) => new PlanFileError(message);
const fold = (text) => text.replace(/\\/g, "/");
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const lf = (text) => text.replace(/\r\n/g, "\n");

// A free-text field is its lines, each with its newline, so an empty field and a single blank line stay apart.
const toLines = (text) =>
  text === "" ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
const fromLines = (lines) => lines.map((l) => `${l}\n`).join("");

function markerOf(text) {
  if (text === IMPLIED) return "implied";
  if (text === PARKED) return "parked";
  return DROPPED.test(text) ? text : null;
}

const markerText = (marker) =>
  marker === "implied" ? IMPLIED : marker === "parked" ? PARKED : marker;

const isMarkOnly = (marker) => marker === "parked" || marker.startsWith("dropped");

// Lines inside a code fence, fence lines included, can never start an issue or a section.
function fenced(lines, from, to) {
  const inside = new Set();
  let open = null;
  for (let i = from; i < to; i++) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (open) {
      inside.add(i);
      if (m && m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "")
        open = null;
    } else if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      open = { ch: m[1][0], len: m[1].length };
      inside.add(i);
    }
  }
  return inside;
}

function parseHeading(rest, line) {
  const bad = () => fail(`malformed issue heading: ${line}`);
  let marker = "";
  let labels = [];
  let title = rest;
  const outer = GROUP.exec(title);
  const found = outer ? markerOf(outer[2]) : null;
  if (found !== null) {
    marker = found;
    title = outer[1];
  }
  if (!isMarkOnly(marker)) {
    const inner = GROUP.exec(title);
    if (!inner) throw bad();
    labels = inner[2] === "" ? [] : inner[2].split(", ").filter((l) => l !== "logic");
    title = inner[1];
  }
  if (title === "") throw bad();
  return { marker, labels, title };
}

function parsePlan(source) {
  const lines = lf(source.replace(/^﻿/, "")).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const goal = /^# Milestone plan: (.+)$/.exec(lines[0] ?? "");
  if (!goal) throw fail("missing header line # Milestone plan:");

  const brief = lines.indexOf(H.brief, 1);
  const headerEnd = brief === -1 ? lines.length : brief;
  const header = (label, required) => {
    for (let i = 1; i < headerEnd; i++) {
      if (lines[i].startsWith(`${label} `) && lines[i].length > label.length + 1)
        return lines[i].slice(label.length + 1);
    }
    if (required) throw fail(`missing header line ${label}`);
    return undefined;
  };
  const milestoneTitle = header(L.title, true);
  const versionProvenance = header(L.provenance, true);
  const sourceBrief = header(L.source, true);
  const receipt = header(L.number, false);
  if (receipt !== undefined && !/^[1-9]\d*$/.test(receipt))
    throw fail(`malformed header line ${L.number} ${receipt}`);

  const need = (heading, from) => {
    const at = from === -1 ? -1 : lines.indexOf(heading, from);
    if (at === -1) throw fail(`missing heading ${heading}`);
    return at;
  };
  if (brief === -1) throw fail(`missing heading ${H.brief}`);
  const endBrief = need(H.endBrief, brief + 1);
  const waves = need(H.waves, endBrief + 1);
  const issues = need(H.issues, waves + 1);
  const grounding = lines.lastIndexOf(H.grounding);
  if (grounding <= issues) throw fail(`missing heading ${H.grounding}`);
  const needs = lines.lastIndexOf(H.needs);
  if (needs <= grounding) throw fail(`missing heading ${H.needs}`);

  const inside = fenced(lines, issues + 1, grounding);
  let advisory = -1;
  for (let i = grounding - 1; i > issues; i--) {
    if (lines[i] === H.advisory && !inside.has(i)) {
      advisory = i;
      break;
    }
  }
  const issuesEnd = advisory === -1 ? grounding : advisory;
  const starts = [];
  for (let i = issues + 1; i < issuesEnd; i++)
    if (!inside.has(i) && ISSUE_HEADING.test(lines[i])) starts.push(i);

  const preambleEnd = starts.length > 0 ? starts[0] : issuesEnd;
  if (lines.slice(issues + 1, preambleEnd).some((l) => l !== ""))
    throw fail(`text before the first issue heading under ${H.issues}`);

  // The blank line before the next marker belongs to the scaffold, so it is not part of the text.
  const section = (from, to) => {
    const body = lines.slice(from, to);
    if (body[body.length - 1] === "") body.pop();
    return fromLines(body);
  };

  const parsedIssues = starts.map((start, i) => {
    const [, tag, rest] = ISSUE_HEADING.exec(lines[start]);
    const { marker, labels, title } = parseHeading(rest, lines[start]);
    const end = i + 1 < starts.length ? starts[i + 1] : issuesEnd;
    return { tag, title, labels, marker, body: section(start + 1, end) };
  });

  let footer = lines.length;
  const tail = lines.slice(-3);
  if (
    lines.length - 3 > needs &&
    tail[0] === "" &&
    tail[1] === "---" &&
    tail[2] === FOOTER
  )
    footer = lines.length - 3;

  const out = {
    goal: goal[1],
    milestoneTitle,
    versionProvenance,
    sourceBrief,
  };
  if (receipt !== undefined) out.milestoneNumber = Number(receipt);
  out.originalBrief = fromLines(lines.slice(brief + 1, endBrief));
  out.waves = section(waves + 1, issues);
  out.issues = parsedIssues;
  if (advisory !== -1) out.advisory = section(advisory + 1, grounding);
  out.grounding = section(grounding + 1, needs);
  out.needsHumanInput =
    footer === lines.length ? section(needs + 1, footer) : fromLines(lines.slice(needs + 1, footer));
  return out;
}

function validateInput(data, readBody) {
  if (!isObject(data)) throw fail("input must be a JSON object");
  const oneLine = (value, name) => {
    if (typeof value !== "string" || value === "" || /[\r\n]/.test(value))
      throw fail(`${name} must be a non-empty string on one line`);
    return value;
  };
  const text = (value, name, fallback) => {
    if (value === undefined || value === null) {
      if (fallback === undefined) throw fail(`${name} must be a string`);
      return fallback;
    }
    if (typeof value !== "string") throw fail(`${name} must be a string`);
    return lf(value);
  };
  const model = {
    goal: oneLine(data.goal, "goal"),
    milestoneTitle: oneLine(data.milestoneTitle, "milestoneTitle"),
    versionProvenance: oneLine(data.versionProvenance, "versionProvenance"),
    sourceBrief: oneLine(data.sourceBrief, "sourceBrief"),
  };
  if (data.milestoneNumber !== undefined && data.milestoneNumber !== null) {
    if (!Number.isInteger(data.milestoneNumber) || data.milestoneNumber < 1)
      throw fail("milestoneNumber must be a positive integer");
    model.milestoneNumber = data.milestoneNumber;
  }
  model.originalBrief = text(data.originalBrief, "originalBrief");
  model.waves = text(data.waves, "waves");
  if (!Array.isArray(data.issues)) throw fail("issues must be an array");
  const seen = new Set();
  model.issues = data.issues.map((e, i) => {
    const at = `issues[${i}]`;
    if (!isObject(e)) throw fail(`${at} must be an object`);
    if (typeof e.tag !== "string" || !TAG.test(e.tag))
      throw fail(`${at}.tag must match #[A-Za-z0-9_-]+`);
    if (seen.has(e.tag)) throw fail(`duplicate tag ${e.tag}`);
    seen.add(e.tag);
    const title = oneLine(e.title, `${at}.title`);
    const labels = e.labels ?? [];
    if (
      !Array.isArray(labels) ||
      !labels.every((l) => typeof l === "string" && /^[^\s,[\]](?:[^,[\]\r\n]*[^\s,[\]])?$/.test(l))
    )
      throw fail(`${at}.labels must be an array of labels without commas or brackets`);
    const marker = e.marker ?? "";
    if (typeof marker !== "string" || (marker !== "" && markerOf(markerText(marker)) === null))
      throw fail(`${at}.marker must be implied, parked, or a dropped - depends on parked marker`);
    let body = "";
    if (isMarkOnly(marker)) {
      if (e.bodyFile !== undefined || (e.body !== undefined && e.body !== ""))
        throw fail(`${at} is marked ${marker.split(" ")[0]} and holds no body`);
    } else if (e.body !== undefined && e.bodyFile !== undefined) {
      throw fail(`${at} holds both body and bodyFile`);
    } else if (typeof e.body === "string") {
      body = lf(e.body);
    } else if (typeof e.bodyFile === "string" && e.bodyFile !== "") {
      body = lf(readBody(e.bodyFile)).replace(/^﻿/, "");
    } else {
      throw fail(`${at} holds neither body nor bodyFile`);
    }
    return { tag: e.tag, title, labels, marker, body };
  });
  if (data.advisory !== undefined && data.advisory !== null)
    model.advisory = text(data.advisory, "advisory");
  model.grounding = text(data.grounding, "grounding", "");
  model.needsHumanInput = text(data.needsHumanInput, "needsHumanInput", "none");
  if (data.slugSource !== undefined && data.slugSource !== null) {
    if (typeof data.slugSource !== "string") throw fail("slugSource must be a string");
    model.slugSource = data.slugSource;
  }
  const parked = data.parked ?? [];
  if (!Array.isArray(parked)) throw fail("parked must be an array");
  model.parked = parked.map((p, i) => {
    if (
      !isObject(p) ||
      !Array.isArray(p.tags) ||
      !p.tags.every((t) => typeof t === "string") ||
      typeof p.question !== "string" ||
      typeof p.reason !== "string"
    )
      throw fail(`parked[${i}] must hold tags, question and reason`);
    return { tags: p.tags, question: p.question, reason: p.reason };
  });
  return model;
}

function headingOf(e) {
  const head = `### ${e.tag} - ${e.title}`;
  if (isMarkOnly(e.marker)) return `${head}   [${markerText(e.marker)}]`;
  const labels = e.labels.filter((l) => l !== "logic");
  const items = labels.includes("ui") ? labels : ["logic", ...labels];
  const implied = e.marker === "implied" ? `   [${IMPLIED}]` : "";
  return `${head}   [${items.join(", ")}]${implied}`;
}

function renderPlan(model) {
  const out = [
    `# Milestone plan: ${model.goal}`,
    "",
    `${L.title} ${model.milestoneTitle}`,
    `${L.provenance} ${model.versionProvenance}`,
    `${L.source} ${model.sourceBrief}`,
  ];
  if (model.milestoneNumber !== undefined)
    out.push(`${L.number} ${model.milestoneNumber}`);
  out.push("", H.brief, ...toLines(model.originalBrief), H.endBrief, "");
  out.push(H.waves, ...toLines(model.waves), "", H.issues);
  if (model.issues.length === 0) out.push("");
  for (const e of model.issues) out.push(headingOf(e), ...toLines(e.body), "");
  if (model.advisory !== undefined)
    out.push(H.advisory, ...toLines(model.advisory), "");
  out.push(H.grounding, ...toLines(model.grounding), "");
  out.push(H.needs, ...toLines(model.needsHumanInput), "", "---", FOOTER);
  return `${out.join("\n")}\n`;
}

function renderNeeds(goal, parked) {
  const cell = (s) => s.replace(/\r\n|[\r\n|]/g, " ");
  const rows = parked.map(
    (p, i) =>
      `| ${i + 1} | ${cell(p.question)} | ${cell(p.reason)} | ${p.tags.map(cell).join(", ")} |`,
  );
  return `${[
    `🔴 Needs human input: ${goal}`,
    "",
    "These items blocked the milestone and were NOT guessed. Resolve each, then re-run plan.",
    "",
    "| # | Item | Why blocked | Blocks |",
    "|---|---|---|---|",
    ...rows,
  ].join("\n")}\n`;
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
      // The temp file was never created.
    }
    throw fail(`cannot write ${fold(target)}`);
  }
}

function readText(file, what) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    throw fail(`cannot read ${what} ${fold(file)}`);
  }
}

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (sub !== "parse" && sub !== "render") throw fail(USAGE);
  const positional = [];
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--out" || arg === "--out-dir") {
      const value = rest[++i];
      if (sub === "parse" || opts[arg] !== undefined || typeof value !== "string" || value === "")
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
  return { sub, file: positional[0], out: opts["--out"], outDir: opts["--out-dir"] };
}

function run(argv) {
  const { sub, file, out, outDir } = parseArgs(argv);
  if (sub === "parse") {
    process.stdout.write(`${JSON.stringify(parsePlan(readText(file, "file")))}\n`);
    return;
  }
  let data;
  try {
    data = JSON.parse(readText(file, "input").replace(/^﻿/, ""));
  } catch (err) {
    if (err instanceof PlanFileError) throw err;
    throw fail(`input is not valid JSON: ${fold(file)}`);
  }
  const model = validateInput(data, (p) => readText(p, "bodyFile"));
  if (outDir === undefined) {
    const text = renderPlan(model);
    if (out === undefined) process.stdout.write(text);
    else writeAtomic(out, text);
    return;
  }
  let name;
  try {
    name = slug(model.slugSource ?? model.goal);
  } catch (err) {
    throw new PlanFileError(err.message, true);
  }
  if (model.parked.length > 0)
    model.needsHumanInput = `see ${NEEDS_DIR_NAME}/needs-product-input-${name}.md`;
  const plan = path.join(outDir, `plan-${name}.md`);
  const planText = renderPlan(model);
  try {
    fs.mkdirSync(outDir, { recursive: true });
  } catch {
    throw fail(`cannot write ${fold(outDir)}`);
  }
  if (model.parked.length > 0)
    writeAtomic(
      path.join(outDir, `needs-product-input-${name}.md`),
      renderNeeds(model.goal, model.parked),
    );
  writeAtomic(plan, planText);
  process.stdout.write(`${fold(plan)}\n`);
}

function main(argv) {
  try {
    run(argv);
  } catch (err) {
    if (!(err instanceof PlanFileError)) throw err;
    process.stderr.write(err.raw ? `${err.message}\n` : `plan-file: ${err.message}\n`);
    process.exitCode = 2;
  }
}

module.exports = { parsePlan, renderPlan };

if (require.main === module) main(process.argv.slice(2));
