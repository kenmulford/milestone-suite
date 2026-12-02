"use strict";

const fs = require("node:fs");

const USAGE = "usage: build-order <input.json>";
const TAG = /^#[A-Za-z0-9_-]+$/;
const EDGE =
  /^(#[A-Za-z0-9_-]+) depends_on (#[A-Za-z0-9_-]+)(?: - [^\n]*)?$/;

class BuildOrderError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.name = "BuildOrderError";
    this.exitCode = exitCode;
  }
}

const malformed = (message) =>
  new BuildOrderError(`build-order: malformed input: ${message}`, 2);

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");

// Tags order by length, then ordinal compare, so #Z sorts before #AA and #99 before #100.
const byTag = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

function validate(data) {
  if (!isObject(data)) throw malformed("not a JSON object");
  if (!Array.isArray(data.candidates))
    throw malformed("candidates must be an array");
  const candidates = data.candidates;
  if (!candidates.every((c) => isObject(c) && typeof c.tag === "string" && TAG.test(c.tag)))
    throw malformed("candidate tag must match #[A-Za-z0-9_-]+");
  const badEdits = candidates.find((c) => c.edits != null && !isStrings(c.edits));
  if (badEdits) throw malformed(`edits of ${badEdits.tag} must be an array of strings`);
  const seen = new Set();
  for (const { tag } of candidates) {
    if (seen.has(tag)) throw malformed(`duplicate tag ${tag}`);
    seen.add(tag);
  }
  if (data.edges != null && !isStrings(data.edges))
    throw malformed("edges must be an array of strings");
  const pairs = [];
  for (const edge of data.edges ?? []) {
    const m = EDGE.exec(edge);
    if (!m) throw malformed(`edge is not a depends_on edge: ${edge}`);
    pairs.push([m[1], m[2]]);
  }
  for (const tag of pairs.flat()) {
    if (!seen.has(tag))
      throw new BuildOrderError(
        `build-order: edge names a tag absent from candidates: ${tag}`,
        2,
      );
  }
  return { candidates, pairs };
}

const unique = (list) => [...new Set(list)];

// Level k holds the tags whose predecessors all sit on lower levels; what is left in `rem` sits on or behind a cycle.
function layers(tags, preds) {
  let rem = tags;
  const lvl = new Map();
  for (let k = 1; ; k++) {
    const ready = rem.filter((t) => (preds.get(t) ?? []).every((p) => !rem.includes(p)));
    if (ready.length === 0) return { rem, lvl };
    for (const t of ready) lvl.set(t, k);
    rem = rem.filter((t) => !ready.includes(t));
  }
}

function predsOf(pairs) {
  const map = new Map();
  for (const [l, r] of pairs) map.set(l, [...(map.get(l) ?? []), r]);
  return map;
}

function buildOrder(data) {
  const { candidates, pairs } = validate(data);
  const tags = candidates.map((c) => c.tag).sort(byTag);
  const rank = new Map(tags.map((t, i) => [t, i]));
  const edits = new Map(
    candidates.map((c) => [c.tag, unique(c.edits ?? [])]),
  );
  const deps = unique(pairs.map(([l, r]) => `${l}\n${r}`)).map((s) => s.split("\n"));

  const first = layers(tags, predsOf(deps));
  if (first.rem.length > 0) {
    let cyc = first.rem;
    for (;;) {
      const kept = cyc.filter((y) => deps.some(([l, r]) => r === y && cyc.includes(l)));
      if (kept.length === cyc.length) break;
      cyc = kept;
    }
    throw new BuildOrderError(`build-order: cycle: ${cyc.join(", ")}`, 1);
  }

  const direct = (a, b) =>
    deps.some(([l, r]) => (l === a && r === b) || (l === b && r === a));
  const shared = [];
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      const [a, b] = [tags[i], tags[j]];
      const both = edits.get(a).filter((p) => edits.get(b).includes(p));
      if (both.length === 0 || direct(a, b)) continue;
      let aFirst = true;
      if (first.lvl.get(a) !== first.lvl.get(b))
        aFirst = first.lvl.get(a) < first.lvl.get(b);
      else if (edits.get(a).length !== edits.get(b).length)
        aFirst = edits.get(a).length < edits.get(b).length;
      const [f, l] = aFirst ? [a, b] : [b, a];
      shared.push({ f, l, p: edits.get(f).filter((p) => edits.get(l).includes(p)) });
    }
  }
  shared.sort((x, y) => rank.get(x.l) - rank.get(y.l) || rank.get(x.f) - rank.get(y.f));

  const preds = predsOf([...deps, ...shared.map(({ l, f }) => [l, f])]);
  const { lvl } = layers(tags, preds);
  const lines = shared.map(({ l, f, p }) => `${l} after ${f} - edits: ${p.join(", ")}`);
  const maxLevel = Math.max(0, ...lvl.values());
  for (let k = 1; k <= maxLevel; k++) {
    const wave = tags.filter((t) => lvl.get(t) === k);
    const items = wave.map((t) => {
      if (k < 2) return t;
      const needs = [...preds.get(t)].sort((a, b) => rank.get(a) - rank.get(b));
      return `${t} (depends on ${needs.join(", ")})`;
    });
    lines.push(`- Wave ${k}${wave.length >= 2 ? " (parallel)" : ""}: ${items.join(", ")}`);
  }
  return lines;
}

function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    let text;
    try {
      text = fs.readFileSync(argv[0], "utf8");
    } catch {
      throw new BuildOrderError(`build-order: cannot read input file: ${argv[0]}`, 2);
    }
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // A parse failure reads as input that is not an object.
    }
    const lines = buildOrder(data);
    if (lines.length > 0) process.stdout.write(`${lines.join("\n")}\n`);
  } catch (err) {
    if (!(err instanceof BuildOrderError)) throw err;
    process.stderr.write(`${err.message}\n`);
    process.exitCode = err.exitCode;
  }
}

module.exports = { buildOrder };

if (require.main === module) main(process.argv.slice(2));
