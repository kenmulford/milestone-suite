"use strict";

// adoption.js <milestone file> <rows file> <repo root>
// Gives each plan row of an adopted milestone an issue number and an action. Exit 0 prints the rows, 1 a stop, 2 an error, each as one JSON line.

const path = require("node:path");
const { byTag, isStrings } = require("./build-order.js");
const { check } = require("./check-issue-body.js");
const { APPLIED, sha256, numbered } = require("./lib/deploy-core.js");
const { parsePlan, renderPlan, PlanFileError } = require("./plan-file.js");
const { normBody, lf, stripBom, readJson, writeAtomic, oneLine, foldPath, isObject } = require("./lib/text.js");

const USAGE = "usage: adoption <milestone file> <rows file> <repo root>";
const TAG = /^#[A-Za-z0-9]+$/;
const EDGE = /^(#[A-Za-z0-9]+) depends_on (#[A-Za-z0-9]+) - [^\r\n]*\S[^\r\n]*$/;

const isIntegers = (v) => Array.isArray(v) && v.every(Number.isInteger);
const ascending = (numbers) => numbers.sort((a, b) => a - b);

// GitHub returns the labels of an issue in no fixed order, so the digest sorts them.
const labelDigest = (names) => sha256(JSON.stringify([...names].sort()));

function load(file) {
  try {
    return readJson(file);
  } catch (err) {
    throw new Error(`cannot ${err instanceof SyntaxError ? "parse" : "read"} ${foldPath(file)}`);
  }
}

const needIn = (file) => (ok, field) => {
  if (!ok) throw new Error(`${foldPath(file)}: ${field}`);
};

// The open issues of the file `deploy.js read-milestone` writes, by number.
function openIssues(file) {
  const data = load(file);
  const need = needIn(file);
  need(isObject(data) && Array.isArray(data.issues), "issues must be an array");
  data.issues.forEach((issue, i) => {
    const at = `issues[${i}]`;
    need(isObject(issue), `${at} must be an object`);
    need(Number.isInteger(issue.number) && issue.number > 0, `${at}.number must be a positive integer`);
    need(typeof issue.title === "string", `${at}.title must be a string`);
    need(typeof issue.body === "string", `${at}.body must be a string`);
    need(isStrings(issue.labels), `${at}.labels must be an array of strings`);
  });
  return new Map(data.issues.map((issue) => [issue.number, issue]));
}

function planMilestones(file) {
  const data = load(file);
  const need = needIn(file);
  need(isObject(data) && Array.isArray(data.milestones), "milestones must be an array");
  return data.milestones.map((milestone, i) => {
    const at = `milestones[${i}]`;
    need(isObject(milestone), `${at} must be an object`);
    const { candidates, edges = [], invariants = [], productGaps = [] } = milestone;
    need(Array.isArray(candidates), `${at}.candidates must be an array`);
    const tags = new Set();
    candidates.forEach((c, j) => {
      const row = `${at}.candidates[${j}]`;
      need(isObject(c) && typeof c.tag === "string" && TAG.test(c.tag), `${row}.tag must match #[A-Za-z0-9]+`);
      need(!tags.has(c.tag), `${row}.tag repeats ${c.tag}`);
      tags.add(c.tag);
      need(c.surface === "ui" || c.surface === "logic", `${row}.surface must be ui or logic`);
      need(c.risk === "light" || c.risk === "heavy", `${row}.risk must be light or heavy`);
      need(c.sources === undefined || isIntegers(c.sources), `${row}.sources must be an array of integers`);
    });
    need(Array.isArray(edges), `${at}.edges must be an array`);
    const pairs = edges.map((edge, j) => {
      const found = typeof edge === "string" ? EDGE.exec(edge) : null;
      need(
        found !== null && tags.has(found[1]) && tags.has(found[2]),
        `${at}.edges[${j}] must be "<tag> depends_on <tag> - <reason>" between two candidates`,
      );
      return [found[1], found[2]];
    });
    need(
      Array.isArray(invariants) && invariants.every((v) => isObject(v) && typeof v.value === "string" && isStrings(v.applies_to)),
      `${at}.invariants must be an array of objects with a string value and an applies_to array of strings`,
    );
    need(
      Array.isArray(productGaps) && productGaps.every((g) => isObject(g) && (g.issues === undefined || isIntegers(g.issues))),
      `${at}.productGaps must be an array of objects whose issues is an array of integers`,
    );
    return { candidates: [...candidates].sort((a, b) => byTag(a.tag, b.tag)), pairs, invariants, productGaps, numbers: new Map() };
  });
}

// Each row takes the lowest open number it names that no earlier row holds.
function assign(milestones, open) {
  const held = new Set();
  return milestones.flatMap((plan, i) =>
    plan.candidates.map((candidate) => {
      const named = ascending([...new Set(candidate.sources ?? [])].filter((n) => open.has(n)));
      const number = named.find((n) => !held.has(n)) ?? null;
      if (number !== null) held.add(number);
      plan.numbers.set(candidate.tag, number);
      return { milestone: i + 1, plan, candidate, named, number };
    }),
  );
}

// The stop text for every open number no row holds and no question names, and every number two rows hold, or null.
function checkMapping(rows, open, questioned) {
  const holders = new Map();
  for (const { number } of rows) if (number !== null) holders.set(number, (holders.get(number) ?? 0) + 1);
  const asked = new Set(questioned);
  const missing = ascending([...open].filter((n) => !holders.has(n) && !asked.has(n)));
  const twice = ascending([...holders].filter(([, count]) => count > 1).map(([n]) => n));
  const found = [];
  if (missing.length > 0) found.push(`No row holds and no question names ${numbered(missing)}.`);
  if (twice.length > 0) found.push(`Two rows hold ${numbered(twice)}.`);
  return found.length > 0 ? found.join(" ") : null;
}

// `render` writes a kept body under `## Issues` as it is, so a heading of an issue, a repo or a section in it, or a fence it never closes, would make the approved plan file unreadable. The row after it shows a fence that runs on.
function fitsPlanFile(body) {
  const issues = [body, ""].map((text, i) => ({ tag: `#${i}`, title: "t", labels: [], marker: "", body: text }));
  const header = { goal: "g", milestoneTitle: "t", versionProvenance: "explicit", sourceBrief: "inline" };
  try {
    const read = parsePlan(renderPlan({ ...header, originalBrief: "", waves: "", issues, grounding: "", needsHumanInput: "none" })).issues;
    return read.length === issues.length && normBody(read[0].body) === normBody(stripBom(lf(body)));
  } catch (err) {
    if (err instanceof PlanFileError) return false;
    throw err;
  }
}

// Whether the original body can stand for the row: the plan file can hold it, and it passes `check-issue-body.js` as the plan skill runs it, with the row's edges written as issue numbers.
function bodyAction({ plan, candidate, number }, issue, dir, repoRoot) {
  if (!fitsPlanFile(issue.body)) return "rewrite";
  const targets = plan.pairs.filter(([from]) => from === candidate.tag).map(([, to]) => plan.numbers.get(to));
  if (targets.includes(null)) return "rewrite";
  const input = (name, text) => {
    const file = path.join(dir, name);
    writeAtomic(file, text);
    return file;
  };
  const args = [
    input(`original-${number}.md`, issue.body),
    repoRoot,
    "--edges",
    input(`edges-${number}.txt`, targets.map((n) => `#${n}\n`).join("")),
  ];
  const invariants = plan.invariants.filter((v) => v.applies_to.includes(candidate.tag));
  if (invariants.length > 0) args.push("--invariants", input(`invariants-${number}.json`, `${JSON.stringify(invariants)}\n`));
  if (candidate.surface === "ui") args.push("--surface", "ui");
  // The driver's triage blocks a `bug` issue with no `Platform source:` line, which only bug mode asks for on a logic row.
  if (issue.labels.some((label) => label.toLowerCase() === "bug")) args.push("--mode", "bug");
  return check(args).status === 0 ? "keep" : "rewrite";
}

function adopt(milestoneFile, rowsFile, repoRoot) {
  const open = openIssues(milestoneFile);
  const milestones = planMilestones(rowsFile);
  const rows = assign(milestones, open);
  const questioned = milestones.flatMap((m) => m.productGaps.flatMap((g) => g.issues ?? []));
  const stop = checkMapping(rows, open.keys(), questioned);
  if (stop !== null) return { stop };

  return {
    rows: rows.map((row) => {
      const { milestone, candidate, named, number } = row;
      const issue = number === null ? null : open.get(number);
      let action = "new";
      if (number !== null) {
        const shared = rows.some((other) => other !== row && other.named.includes(number));
        action = shared ? "split" : bodyAction(row, issue, path.dirname(rowsFile), repoRoot);
      }
      const wanted = APPLIED.filter((name) => name === `risk:${candidate.risk}` || (name === "ui" && candidate.surface === "ui"));
      const has = (issue?.labels ?? []).map((label) => label.toLowerCase());
      return {
        milestone,
        tag: candidate.tag,
        number,
        action,
        of: number === null ? (named[0] ?? null) : null,
        title: issue?.title ?? null,
        add: wanted.filter((name) => !has.includes(name)),
        remove: APPLIED.filter((name) => has.includes(name) && !wanted.includes(name)),
        digests: issue === null ? null : { title: sha256(issue.title), body: sha256(issue.body), labels: labelDigest(issue.labels) },
      };
    }),
  };
}

function execute(argv) {
  let status;
  let line;
  try {
    if (argv.length !== 3) throw new Error(USAGE);
    line = adopt(...argv);
    status = line.stop === undefined ? 0 : 1;
  } catch (err) {
    line = { error: oneLine(err.message) };
    status = 2;
  }
  return { status, stdout: `${JSON.stringify(line)}\n`, stderr: "" };
}

function main(argv) {
  const { status, stdout, stderr } = execute(argv);
  if (stderr !== "") process.stderr.write(stderr);
  if (stdout !== "") process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute, checkMapping, labelDigest };

if (require.main === module) main(process.argv.slice(2));
