"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { slug } = require("../contracts/slug.js");
const { parseWaves, capWaves, issueCount } = require("../contracts/wave-summary.js");
const { fenceMask } = require("./lib/markdown.js");
const { stripBom, lf, foldPath: fold, isObject, REPO_NAME, readText: readFile, writeAtomic: writeFileAtomic } = require("./lib/text.js");

const USAGE =
  "usage: plan-file parse <file> | plan-file outline <file> | plan-file render <input.json> [--out <file> | --out-dir <dir>]";
const TAG = /^#[A-Za-z0-9]+$/;
const ISSUE_HEADING = /^### (#[A-Za-z0-9]+) - (.*)$/;
const TAG_HEADING = /^### #\S* - /;
const GROUP = /^(.*) {3}\[([^[\]]*)\]$/;
// The `### Repo: ` prefix is tested on its own so a malformed name is refused, not read as body text.
const REPO_HEADING = "### Repo: ";
const ROLE = "Role: ";
const IMPLIED = "implied - review / trim / augment";
const PARKED = "parked - needs product input";
const DROPPED = /^dropped - depends on parked [^[\]\r\n]+$/;
const FOOTER =
  "This plan file is the build artifact. Run `/milestone-feeder:create` to deploy it to GitHub (it ensures the labels, creates-or-adopts the milestone by the exact title above, opens each surviving issue, rewrites the slug references to real issue numbers, and patches the milestone description with the Wave order). `plan` wrote no GitHub state.";
const NEEDS_DIR_NAME = ".milestone-feeder";

const H = {
  adoption: "## Adoption",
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
  home: "Home repo:",
  card: "Planning card:",
};
// The lines of the Adoption section. None starts like a header label of `L`, because the header read covers the section, and every value follows its label, so no title or question is read as a heading.
const A = {
  milestone: "Adopted milestone: ",
  outside: "Outside issues: ",
  row: "### Adopted row ",
  action: "- Action: ",
  issue: "- Issue: ",
  source: "- Source issue: ",
  oldTitle: "- Old title: ",
  newTitle: "- New title: ",
  add: "- Labels added: ",
  remove: "- Labels removed: ",
  titleDigest: "- Title digest: ",
  bodyDigest: "- Body digest: ",
  labelsDigest: "- Labels digest: ",
  question: "- Question: ",
  noQuestions: "- Questions: none",
};
const UNHELD = /^- Question on #([1-9]\d*): ([\s\S]*)$/;
const ACTIONS = ["keep", "rewrite", "split", "new"];
// A `- Wave ` line is the form build-order.js reads, so the count of these lines is the count of waves.
const WAVE_LINE = "- Wave ";
// The limits keep the description short, and `#` is refused because deploy.js rewrites `#<tag>` text in it.
const LIMIT = { goal: 240, entry: 60, label: 80 };

class PlanFileError extends Error {
  constructor(message, raw = false) {
    super(message);
    this.name = "PlanFileError";
    this.raw = raw;
  }
}

const fail = (message) => new PlanFileError(message);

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
  fenceMask(lines.slice(from, to)).forEach((is, k) => {
    if (is) inside.add(from + k);
  });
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

// A `### Repo: ` line outside a fence starts a group, and a name that does not read as <owner>/<name> is refused so it never reads as text of the row above.
function repoGroups(lines, from, to, inside) {
  const groups = [];
  for (let i = from; i < to; i++) {
    if (inside.has(i) || !lines[i].startsWith(REPO_HEADING)) continue;
    const repo = lines[i].slice(REPO_HEADING.length);
    if (!REPO_NAME.test(repo)) throw fail(`malformed repo heading: ${lines[i]}`);
    if (groups.some((g) => g.repo === repo)) throw fail(`repeated repo heading: ${lines[i]}`);
    groups.push({ repo, at: i });
  }
  return groups;
}

const flat = (text) => text.replace(/\r\n|[\r\n]/g, " ");

// The one check of an adoption value, for a render input and for a parsed section, so both name a bad field the same way. It returns only what the section holds.
function checkAdoption(value) {
  // deploy-core requires this file, so it is read here, as `outlinePlan` does.
  const { APPLIED, HEX64 } = require("./lib/deploy-core.js");
  const need = (ok, field, must) => {
    if (!ok) throw fail(`${field} must ${must}`);
  };
  const positive = (v, field) => {
    need(Number.isInteger(v) && v > 0, field, "be a positive integer");
    return v;
  };
  const object = (v, field) => {
    need(isObject(v), field, "be an object");
    return v;
  };
  const each = (v, field, read) => {
    need(Array.isArray(v), field, "be an array");
    return v.map((item, i) => read(item, `${field}[${i}]`));
  };
  const question = (v, field) => {
    need(typeof v === "string", field, "be a string");
    return flat(v);
  };
  const label = (v, field) => {
    need(APPLIED.includes(v), field, `be one of ${APPLIED.join(", ")}`);
    return v;
  };
  const digest = (v, field) => {
    need(typeof v === "string" && HEX64.test(v), field, "be 64 hex characters");
    return v;
  };
  const tags = new Set();
  const numbers = new Set();
  const entry = (item, at) => {
    const { tag, action, number, of, title, digests, add, remove, questions } = object(item, at);
    need(typeof tag === "string" && TAG.test(tag), `${at}.tag`, "match #[A-Za-z0-9]+");
    need(!tags.has(tag), `${at}.tag`, `not repeat ${tag}`);
    tags.add(tag);
    need(ACTIONS.includes(action), `${at}.action`, `be one of ${ACTIONS.join(", ")}`);
    const row = { tag, number: null, action, of: null, title: null };
    if (action === "new") {
      if (of !== undefined && of !== null) row.of = positive(of, `${at}.of`);
    } else {
      row.number = positive(number, `${at}.number`);
      need(!numbers.has(number), `${at}.number`, `not repeat ${number}`);
      numbers.add(number);
      need(typeof title === "string" && title !== "" && !/[\r\n]/.test(title), `${at}.title`, "be a non-empty string on one line");
      row.title = title;
    }
    row.add = each(add, `${at}.add`, label);
    row.remove = each(remove, `${at}.remove`, label);
    row.digests = null;
    if (action !== "new") {
      const given = object(digests, `${at}.digests`);
      row.digests = Object.fromEntries(["title", "body", "labels"].map((key) => [key, digest(given[key], `${at}.digests.${key}`)]));
    }
    row.questions = each(questions, `${at}.questions`, question);
    return row;
  };
  object(value, "adoption");
  return {
    milestoneNumber: positive(value.milestoneNumber, "adoption.milestoneNumber"),
    outside: each(value.outside, "adoption.outside", positive),
    rows: each(value.rows, "adoption.rows", entry),
    unheld: each(value.unheld, "adoption.unheld", (item, at) => ({
      number: positive(object(item, at).number, `${at}.number`),
      question: question(item.question, `${at}.question`),
    })),
  };
}

// A parked row says what it waits on, from its entry and from each parked item that names it.
function parkedQuestions(adoption, issues, parked) {
  const { NO_QUESTION } = require("./lib/deploy-core.js");
  const waiting = new Set(issues.filter((i) => i.marker === "parked").map((i) => i.tag));
  for (const row of adoption.rows) {
    if (!waiting.has(row.tag)) continue;
    const asked = parked.filter((p) => p.tags.includes(row.tag)).map((p) => flat(p.question));
    const all = [...new Set([...row.questions, ...asked])].filter((q) => q.trim() !== "");
    row.questions = all.length > 0 ? all : [NO_QUESTION];
  }
  return adoption;
}

// The new-title line is the row's own title, so the plan has one source for it, and an entry whose tag names no row has none.
function adoptionLines({ milestoneNumber, outside, rows, unheld }, issues) {
  const list = (items) => (items.length === 0 ? "none" : items.join(", "));
  const titles = new Map(issues.map((i) => [i.tag, i.title]));
  const out = [H.adoption, `${A.milestone}${milestoneNumber}`, `${A.outside}${list(outside.map((n) => `#${n}`))}`];
  for (const u of unheld) out.push(`- Question on #${u.number}: ${u.question}`);
  for (const row of rows) {
    out.push("", `${A.row}${row.tag}`, `${A.action}${row.action}`);
    if (row.number !== null) out.push(`${A.issue}#${row.number}`);
    if (row.of !== null) out.push(`${A.source}#${row.of}`);
    if (row.title !== null) out.push(`${A.oldTitle}${row.title}`);
    if (titles.has(row.tag)) out.push(`${A.newTitle}${titles.get(row.tag)}`);
    out.push(`${A.add}${list(row.add)}`, `${A.remove}${list(row.remove)}`);
    if (row.digests !== null)
      out.push(
        `${A.titleDigest}${row.digests.title}`,
        `${A.bodyDigest}${row.digests.body}`,
        `${A.labelsDigest}${row.digests.labels}`,
      );
    if (row.questions.length === 0) out.push(A.noQuestions);
    else out.push(...row.questions.map((q) => `${A.question}${q}`));
  }
  return out;
}

// A value that is absent or not in its form is passed on as it is, so `checkAdoption` names its field.
function parseAdoption(lines) {
  let at = 0;
  const take = (label) => (lines[at]?.startsWith(label) ? lines[at++].slice(label.length) : undefined);
  const numberOf = (form) => (text) => {
    const found = text === undefined ? null : form.exec(text);
    return found === null ? text : Number(found[1]);
  };
  const plain = numberOf(/^([1-9]\d*)$/);
  const issue = numberOf(/^#([1-9]\d*)$/);
  const list = (text, read = (item) => item) => {
    if (text === undefined) return undefined;
    return text === "none" ? [] : text.split(", ").map(read);
  };
  const value = { milestoneNumber: plain(take(A.milestone)), outside: list(take(A.outside), issue), rows: [], unheld: [] };
  for (let found; (found = UNHELD.exec(lines[at] ?? "")) !== null; at++)
    value.unheld.push({ number: Number(found[1]), question: found[2] });
  while (at < lines.length) {
    if (lines[at] !== "" || !lines[at + 1]?.startsWith(A.row)) throw fail(`adoption: unexpected line ${lines[at]}`);
    at++;
    const tag = take(A.row);
    const action = take(A.action);
    const isNew = action === "new";
    const number = isNew ? null : issue(take(A.issue));
    const of = isNew ? issue(take(A.source)) : null;
    const title = isNew ? null : take(A.oldTitle);
    take(A.newTitle);
    const add = list(take(A.add));
    const remove = list(take(A.remove));
    const digests = isNew ? null : { title: take(A.titleDigest), body: take(A.bodyDigest), labels: take(A.labelsDigest) };
    let questions;
    if (lines[at] === A.noQuestions) {
      questions = [];
      at++;
    } else {
      for (let q; (q = take(A.question)) !== undefined; ) (questions ??= []).push(q);
    }
    value.rows.push({ tag, number, action, of, title, add, remove, digests, questions });
  }
  return checkAdoption(value);
}

function parsePlan(source) {
  const lines = lf(stripBom(source)).split("\n");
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
  const home = header(L.home, false);
  const planningCard = header(L.card, false);

  const need = (heading, from) => {
    const at = from === -1 ? -1 : lines.indexOf(heading, from);
    if (at === -1) throw fail(`missing heading ${heading}`);
    return at;
  };
  if (brief === -1) throw fail(`missing heading ${H.brief}`);
  // The section is looked for above the brief only, so a brief or a body that quotes the heading changes nothing.
  const adopted = lines.slice(0, brief).indexOf(H.adoption);
  let endBrief;
  if (adopted === -1) endBrief = need(H.endBrief, brief + 1);
  else {
    // A brief made of issue texts can quote its own end line, so a plan with the section ends it only where the Wave section follows.
    endBrief = lines.findIndex((l, i) => i > brief && l === H.endBrief && lines[i + 1] === "" && lines[i + 2] === H.waves);
    if (endBrief === -1) throw fail(`missing heading ${H.endBrief}`);
  }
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
  for (let i = issues + 1; i < issuesEnd; i++) {
    if (inside.has(i)) continue;
    if (ISSUE_HEADING.test(lines[i])) starts.push(i);
    // A tag outside the pattern would otherwise read as body text of the issue above it.
    else if (TAG_HEADING.test(lines[i])) throw fail(`issue heading tag must match #[A-Za-z0-9]+: ${lines[i]}`);
  }

  const issueGroups = repoGroups(lines, issues + 1, issuesEnd, inside);
  const waveGroups = repoGroups(lines, waves + 1, issues, fenced(lines, waves + 1, issues));
  const names = (groups) => groups.map((g) => g.repo).join("\n");
  if (names(waveGroups) !== names(issueGroups))
    throw fail(`repo groups under ${H.waves} differ from the repo groups under ${H.issues}`);
  const grouped = issueGroups.length > 0;
  if (!grouped && (home !== undefined || planningCard !== undefined))
    throw fail(`header line ${home !== undefined ? L.home : L.card} in a plan with no repo group`);
  if (grouped) {
    if (home === undefined) throw fail(`missing header line ${L.home}`);
    if (!issueGroups.some((g) => g.repo === home))
      throw fail(`header line ${L.home} ${home} names no repo group`);
  }

  let adoption;
  if (adopted !== -1) {
    if (grouped) throw fail("adoption must be absent when repos is non-empty");
    const section = lines.slice(adopted + 1, brief);
    if (section[section.length - 1] === "") section.pop();
    adoption = parseAdoption(section);
  }

  const preambleEnd = grouped ?issueGroups[0].at : starts.length > 0 ? starts[0] : issuesEnd;
  if (lines.slice(issues + 1, preambleEnd).some((l) => l !== ""))
    throw fail(`text before the first ${grouped ? "repo" : "issue"} heading under ${H.issues}`);
  if (grouped && lines.slice(waves + 1, waveGroups[0].at).some((l) => l !== ""))
    throw fail(`text before the first repo heading under ${H.waves}`);

  // A row ends at the next row, the next repo heading or the end of the section.
  const stops = [...starts, ...issueGroups.map((g) => g.at), issuesEnd].sort((a, b) => a - b);
  const endOf = (at) => stops.find((s) => s > at);
  const roles = issueGroups.map((g) => {
    const end = endOf(g.at);
    const role = g.at + 1 < end ? lines[g.at + 1] : "";
    if (!role.startsWith(ROLE) || role.length === ROLE.length)
      throw fail(`repo heading has no ${ROLE.trimEnd()} line: ${lines[g.at]}`);
    if (lines.slice(g.at + 2, end).some((l) => l !== ""))
      throw fail(`text under repo heading before its first issue: ${lines[g.at]}`);
    return role.slice(ROLE.length);
  });

  // The blank line before the next marker belongs to the scaffold, so it is not part of the text.
  const section = (from, to) => {
    const body = lines.slice(from, to);
    if (body[body.length - 1] === "") body.pop();
    return fromLines(body);
  };

  const parsedIssues = starts.map((start) => {
    const [, tag, rest] = ISSUE_HEADING.exec(lines[start]);
    const { marker, labels, title } = parseHeading(rest, lines[start]);
    const issue = { tag, title, labels, marker, body: section(start + 1, endOf(start)) };
    if (grouped) issue.repo = issueGroups.filter((g) => g.at < start).pop().repo;
    return issue;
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
  if (grouped) out.home = home;
  if (planningCard !== undefined) out.planningCard = planningCard;
  if (adoption !== undefined) out.adoption = adoption;
  out.originalBrief = fromLines(lines.slice(brief + 1, endBrief));
  // Each repo's Wave lines sit under its own heading, so the top-level text is empty.
  out.waves = grouped ? "" : section(waves + 1, issues);
  if (grouped)
    out.repos = issueGroups.map((g, k) => ({
      repo: g.repo,
      role: roles[k],
      waves: section(waveGroups[k].at + 1, waveGroups[k + 1]?.at ?? issues),
    }));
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
  const given = (value) => value !== undefined && value !== null;
  const limited = (value, name, max) => {
    if (value.includes("#")) throw fail(`${name} must not contain #`);
    if ([...value].length > max) throw fail(`${name} must be at most ${max} characters`);
    return value;
  };
  // An absent list reads as empty, as labels does, and the waves labels must match the Wave lines of the same scope.
  const summaryOf = (value, name, wavesText) => {
    if (!isObject(value)) throw fail(`${name} must be an object`);
    const list = (key, max) => {
      const items = value[key] ?? [];
      if (!Array.isArray(items)) throw fail(`${name}.${key} must be an array`);
      return items.map((v, j) => limited(oneLine(v, `${name}.${key}[${j}]`), `${name}.${key}[${j}]`, max));
    };
    const summary = {
      goal: limited(oneLine(value.goal, `${name}.goal`), `${name}.goal`, LIMIT.goal),
      added: list("added", LIMIT.entry),
      changed: list("changed", LIMIT.entry),
      removed: list("removed", LIMIT.entry),
      waves: list("waves", LIMIT.label),
    };
    const lines = toLines(wavesText).filter((l) => l.startsWith(WAVE_LINE)).length;
    if (summary.waves.length !== lines)
      throw fail(`${name}.waves holds ${summary.waves.length} labels but the waves text holds ${lines} Wave lines`);
    return summary;
  };
  let repos = [];
  if (given(data.repos)) {
    if (!Array.isArray(data.repos)) throw fail("repos must be an array");
    const names = new Set();
    repos = data.repos.map((r, i) => {
      const at = `repos[${i}]`;
      if (!isObject(r)) throw fail(`${at} must be an object`);
      if (typeof r.repo !== "string" || !REPO_NAME.test(r.repo))
        throw fail(`${at}.repo must be <owner>/<name>`);
      if (names.has(r.repo)) throw fail(`duplicate ${at}.repo ${r.repo}`);
      names.add(r.repo);
      const row = { repo: r.repo, role: oneLine(r.role, `${at}.role`), waves: text(r.waves, `${at}.waves`) };
      if (given(r.summary)) row.summary = summaryOf(r.summary, `${at}.summary`, row.waves);
      return row;
    });
  }
  const grouped = repos.length > 0;
  if (grouped) {
    model.repos = repos;
    if (typeof data.home !== "string" || !repos.some((r) => r.repo === data.home))
      throw fail("home must be the repo of one of repos");
    model.home = data.home;
  } else if (given(data.home)) {
    throw fail("home must be absent when repos is absent or empty");
  }
  if (given(data.planningCard)) {
    if (!grouped) throw fail("planningCard must be absent when repos is absent or empty");
    model.planningCard = oneLine(data.planningCard, "planningCard");
  }
  model.originalBrief = text(data.originalBrief, "originalBrief");
  model.waves = text(data.waves, "waves", grouped ? "" : undefined);
  if (grouped && model.waves !== "") throw fail("waves must be empty when repos is non-empty");
  if (given(data.summary)) {
    if (grouped) throw fail("summary must be absent when repos is non-empty");
    model.summary = summaryOf(data.summary, "summary", model.waves);
  }
  if (!Array.isArray(data.issues)) throw fail("issues must be an array");
  const seen = new Set();
  model.issues = data.issues.map((e, i) => {
    const at = `issues[${i}]`;
    if (!isObject(e)) throw fail(`${at} must be an object`);
    if (typeof e.tag !== "string" || !TAG.test(e.tag))
      throw fail(`${at}.tag must match #[A-Za-z0-9]+`);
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
      body = stripBom(lf(readBody(e.bodyFile)));
    } else {
      throw fail(`${at} holds neither body nor bodyFile`);
    }
    const row = { tag: e.tag, title, labels, marker, body };
    if (grouped) {
      if (typeof e.repo !== "string" || !repos.some((r) => r.repo === e.repo))
        throw fail(`${at}.repo must be the repo of one of repos`);
      row.repo = e.repo;
    } else if (given(e.repo)) {
      throw fail(`${at}.repo must be absent when repos is absent or empty`);
    }
    return row;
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
  if (given(data.adoption)) {
    if (grouped) throw fail("adoption must be absent when repos is non-empty");
    model.adoption = parkedQuestions(checkAdoption(data.adoption), model.issues, model.parked);
  }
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

// The summary lines open the scope's waves text, and the blank line after them is written only when Wave text follows.
function summaryLines(summary, wavesText) {
  const lines = toLines(wavesText);
  if (summary === undefined) return lines;
  const named = (prefix, names) => (names.length === 0 ? [] : [`${prefix} ${names.join(", ")}`]);
  return [
    `Goal: ${summary.goal}`,
    ...named("Added:", summary.added),
    ...named("Changed:", summary.changed),
    ...named("Removed:", summary.removed),
    ...summary.waves.map((label, k) => `Wave ${k + 1}: ${label}`),
    ...(lines.length === 0 ? [] : [""]),
    ...lines,
  ];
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
  if (model.home !== undefined) out.push(`${L.home} ${model.home}`);
  if (model.planningCard !== undefined) out.push(`${L.card} ${model.planningCard}`);
  out.push("");
  if (model.adoption !== undefined) out.push(...adoptionLines(model.adoption, model.issues), "");
  out.push(H.brief, ...toLines(model.originalBrief), H.endBrief, "");
  const repos = model.repos ?? [];
  out.push(H.waves);
  if (repos.length === 0) out.push(...summaryLines(model.summary, model.waves), "");
  for (const r of repos) out.push(`${REPO_HEADING}${r.repo}`, ...summaryLines(r.summary, r.waves), "");
  out.push(H.issues);
  if (repos.length === 0) {
    if (model.issues.length === 0) out.push("");
    for (const e of model.issues) out.push(headingOf(e), ...toLines(e.body), "");
  }
  for (const r of repos) {
    out.push(`${REPO_HEADING}${r.repo}`, `${ROLE}${r.role}`, "");
    for (const e of model.issues)
      if (e.repo === r.repo) out.push(headingOf(e), ...toLines(e.body), "");
  }
  if (model.advisory !== undefined)
    out.push(H.advisory, ...toLines(model.advisory), "");
  out.push(H.grounding, ...toLines(model.grounding), "");
  out.push(H.needs, ...toLines(model.needsHumanInput), "", "---", FOOTER);
  return `${out.join("\n")}\n`;
}

// The expected side holds what renderPlan rewrites on purpose, so only a real loss counts as a difference.
function firstDifference(read, model) {
  const textOf = (text) => fromLines(toLines(text));
  const wavesOf = (scope) => fromLines(summaryLines(scope.summary, scope.waves));
  const keyOf = (got, expected) => Object.keys(expected).find((key) => !isDeepStrictEqual(got[key], expected[key]));
  if (read.originalBrief !== textOf(model.originalBrief)) return "originalBrief";
  if (read.waves !== wavesOf(model)) return "waves";
  const repos = model.repos ?? [];
  const written = repos.length === 0 ? model.issues : repos.flatMap((r) => model.issues.filter((e) => e.repo === r.repo));
  for (const [k, e] of written.slice(0, read.issues.length).entries()) {
    const labels = isMarkOnly(e.marker) ? [] : e.labels.filter((l) => l !== "logic");
    const key = keyOf(read.issues[k], { ...e, labels, body: textOf(e.body) });
    if (key !== undefined) return `issues[${model.issues.indexOf(e)}].${key}`;
  }
  if (read.issues.length !== written.length) return "issues";
  const readRepos = read.repos ?? [];
  for (const [i, r] of repos.slice(0, readRepos.length).entries()) {
    const key = keyOf(readRepos[i], { repo: r.repo, role: r.role, waves: wavesOf(r) });
    if (key !== undefined) return `repos[${i}].${key}`;
  }
  if (readRepos.length !== repos.length) return "repos";
  return isDeepStrictEqual(read.adoption, model.adoption) ? null : "adoption";
}

// parsePlan finds the sections by their heading lines, so text that copies one reads back as another plan.
function checkedPlan(model) {
  const text = renderPlan(model);
  const refused = (part) => fail(`the plan file would not read back as written: ${part}`);
  let read;
  try {
    read = parsePlan(text);
  } catch (err) {
    if (!(err instanceof PlanFileError)) throw err;
    throw refused(err.message);
  }
  const part = firstDifference(read, model);
  if (part !== null) throw refused(part);
  return text;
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
  try {
    writeFileAtomic(target, text);
  } catch (err) {
    throw fail(err.message);
  }
}

function readText(file, what) {
  try {
    return readFile(file);
  } catch {
    throw fail(`cannot read ${what} ${fold(file)}`);
  }
}

// A wave counts the tags that name a surviving row, so a parked or dropped row and a stale tag add nothing, and a wave with none is not listed.
function outlineBlock(wavesText, survivors) {
  const entries = [];
  let total = 0;
  for (const wave of parseWaves(wavesText)) {
    const tags = wave.tags.filter((t) => survivors.has(t));
    if (tags.length === 0) continue;
    total += tags.length;
    const line = `Wave ${wave.number} (${issueCount(tags.length)}): ${wave.label ?? tags.join(", ")}`;
    entries.push({ number: wave.number, issues: tags.length, finished: false, line });
  }
  return { lines: capWaves(entries), total };
}

function outlinePlan(plan) {
  // The rows deploy.js creates, not only the unmarked ones, because it also skips a row whose Dependencies reach a parked or dropped row. deploy-core requires this file, so it is read here and not at the top, because a require at the top would load it half made.
  const { sortRows } = require("./lib/deploy-core.js");
  const survivors = new Set(sortRows(plan).rows.map((i) => i.tag));
  const scopes = plan.repos
    ? plan.repos.map((r) => ({ heading: r.repo, waves: r.waves }))
    : [{ heading: undefined, waves: plan.waves }];
  const blocks = scopes.map(({ heading, waves }) => {
    const { lines, total } = outlineBlock(waves, survivors);
    return [...(heading === undefined ? [] : [heading]), ...lines, "", `Total issues: ${total}`].join("\n");
  });
  return `${blocks.join("\n\n")}\n`;
}

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (sub !== "parse" && sub !== "outline" && sub !== "render") throw fail(USAGE);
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
  return { sub, file: positional[0], out: opts["--out"], outDir: opts["--out-dir"] };
}

function run(argv) {
  const { sub, file, out, outDir } = parseArgs(argv);
  if (sub === "parse") {
    process.stdout.write(`${JSON.stringify(parsePlan(readText(file, "file")))}\n`);
    return;
  }
  if (sub === "outline") {
    process.stdout.write(outlinePlan(parsePlan(readText(file, "file"))));
    return;
  }
  let data;
  try {
    data = JSON.parse(stripBom(readText(file, "input")));
  } catch (err) {
    if (err instanceof PlanFileError) throw err;
    throw fail(`input is not valid JSON: ${fold(file)}`);
  }
  const model = validateInput(data, (p) => readText(p, "bodyFile"));
  if (outDir === undefined) {
    const text = checkedPlan(model);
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
  const planText = checkedPlan(model);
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

module.exports = { parsePlan, renderPlan, PlanFileError, WAVE_LINE };

if (require.main === module) main(process.argv.slice(2));
