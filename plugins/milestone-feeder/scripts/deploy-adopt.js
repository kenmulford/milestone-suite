"use strict";

const { labelDigest } = require("./adoption.js");
const {
  DeployError,
  USAGE,
  APPLIED,
  NO_QUESTION,
  sha256,
  parseFlags,
  ghWrite,
  atIssue,
  writeArgs,
  readMilestones,
  readIssues,
  examiner,
  matchRows,
  priorEntryFor,
  rewriteTags,
  findTags,
  closedWarning,
  backLinkPattern,
  labelNames,
  postOnce,
  postHandChecks,
  writeRecord,
  appliedLabels,
  createIssue,
  missingLabels,
  ensureLabels,
  loadPlan,
} = require("./lib/deploy-core.js");
const { normBody: norm, oneLine, foldPath: fold } = require("./lib/text.js");

const RED = "🔴";
// No suite comment opens so, and the driver's triage reads from it that the body replaces the comment's text.
const ORIGINAL = "Original text of this issue. The issue body replaces it.";
const WAVE_LINE = "- Wave ";

const stop = (line) => new DeployError(3, "", `${RED} ${line}\n`);

// ---- one existing issue

function labelsHold(names, { add, remove }) {
  const has = names.map((n) => n.toLowerCase());
  return add.every((n) => has.includes(n)) && !remove.some((n) => has.includes(n));
}

// The live labels with only the suite labels of the entry changed, because every other label is the team's own.
function relabel(names, { add, remove }) {
  const kept = names.filter((n) => !remove.includes(n.toLowerCase()));
  const has = kept.map((n) => n.toLowerCase());
  return [...kept, ...add.filter((n) => !has.includes(n))];
}

// The live issue is still the one the plan was made from.
const matchesDigests = (spec, facts, candidate) =>
  sha256(facts.title) === spec.digests.title &&
  sha256(facts.body) === spec.digests.body &&
  labelDigest(labelNames(candidate)) === spec.digests.labels;

// The live issue already holds what a write of the row would leave.
function holdsTarget(spec, row, facts, candidate, target) {
  if (!labelsHold(labelNames(candidate), spec)) return false;
  if (spec.action === "keep") return sha256(facts.title) === spec.digests.title && sha256(facts.body) === spec.digests.body;
  return facts.title === row.title && norm(facts.body) === norm(target);
}

// A row whose record still holds the original body of an untouched issue was parked or skipped at adopt time, so it has had no write.
const awaitsFirstWrite = (spec, base, facts, candidate) =>
  spec !== undefined &&
  spec.number !== null &&
  spec.action !== "keep" &&
  base !== null &&
  sha256(base) === spec.digests.body &&
  matchesDigests(spec, facts, candidate);

// The original body goes into its comment before the edit that replaces it, so a failed comment leaves the body as it was.
function writeIssue({ spec, row, facts, candidate, target, permissions }) {
  const { number } = candidate;
  const labels = relabel(labelNames(candidate), spec);
  if (spec.action !== "keep" && facts.body.trim() !== "")
    postOnce(number, `${ORIGINAL}\n\n${facts.body}`, facts.comments, permissions, `original body comment on #${number}`);
  const fields = spec.action === "keep" ? { labels } : { title: row.title, body: target, labels };
  ghWrite(writeArgs(`issues/${number}`, "PATCH"), fields, row.tag);
}

// ---- matching

// A row that keeps a number is looked up by that number alone. Any other row is matched against the issues the adoption section does not list, so it cannot take another row's issue.
function matchAdopted(rows, adoption, recorded, candidates, inspect) {
  const specs = new Map(adoption.rows.map((r) => [r.tag, r]));
  const listed = new Set([
    ...adoption.rows.flatMap((r) => [r.number, r.of]),
    ...adoption.outside,
    ...adoption.unheld.map((u) => u.number),
  ]);
  const numberOf = (row) => specs.get(row.tag)?.number ?? null;
  const found = matchRows(
    rows.filter((r) => numberOf(r) === null),
    recorded,
    candidates.filter((c) => !listed.has(c.number)),
    inspect,
  );
  for (const row of rows) {
    const candidate = candidates.find((c) => c.number === numberOf(row));
    if (candidate === undefined) continue;
    const seen = inspect(candidate);
    if (!seen.outside) found.set(row.tag, { candidate, facts: seen.facts });
  }
  return found;
}

// ---- the milestone description

// The live text without its final back-link line, and that line.
function splitDescription(live) {
  const lines = norm(live).split("\n");
  const link = backLinkPattern().test(lines[lines.length - 1]) ? lines.pop() : undefined;
  return { head: lines.join("\n").replace(/\n+$/, ""), link };
}

const endsInBlock = (head, block) => {
  const added = norm(block);
  return added === "" || head === added || head.endsWith(`\n${added}`);
};

function descriptionWith({ head, link }, block) {
  const text = head === "" ? block : `${head}\n\n${block}`;
  return link === undefined ? text : `${text.replace(/\n+$/, "")}\n\n${link}`;
}

// ---- adopt

// Rows and adoption entries pair one to one by tag; `checkAdoption` has refused a tag on two entries.
function pairedEntries(plan) {
  const specs = new Map(plan.adoption.rows.map((r) => [r.tag, r]));
  const seen = new Set();
  for (const { tag } of plan.issues) {
    if (seen.has(tag)) throw new DeployError(2, `deploy: plan tag ${tag} is on two plan rows`);
    if (!specs.has(tag)) throw new DeployError(2, `deploy: plan row ${tag} has no adoption entry`);
    seen.add(tag);
  }
  const alone = plan.adoption.rows.find((r) => !seen.has(r.tag));
  if (alone !== undefined) throw new DeployError(2, `deploy: adoption entry ${alone.tag} has no plan row`);
  return specs;
}

function runAdopt(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 1 || positionals[0] === "") throw new DeployError(2, USAGE);
  const file = positionals[0];
  const { plan, prior, priorBody, parked, skipped, rows, planTags, recordFile } = loadPlan(file);
  const { adoption } = plan;
  if (adoption === undefined) throw new DeployError(2, `deploy: ${fold(file)} has no adoption section, so run /milestone-feeder:create`);
  const specs = pairedEntries(plan);
  const milestoneNumber = adoption.milestoneNumber;
  if (prior !== null && prior.milestone !== null && prior.milestone !== milestoneNumber)
    throw new DeployError(2, `deploy: ${fold(recordFile)} names milestone #${prior.milestone}, not the adopted milestone #${milestoneNumber}`);
  const numberOf = (row) => specs.get(row.tag).number;

  // Every read finishes before the first write.
  const milestone = readMilestones().find((m) => m.number === milestoneNumber);
  if (milestone === undefined) throw stop(`No milestone has the number ${milestoneNumber}, and adopt never creates one.`);
  const candidates = readIssues(milestoneNumber);
  const permissions = Object.create(null);
  const examineOnce = examiner(permissions);
  const inspect = (c) => atIssue(c.number, () => examineOnce(c));
  const recorded = prior?.issues ?? {};
  const waiting = plan.issues.filter((i) => parked.has(i.tag) || skipped.has(i.tag));
  const matched = matchAdopted([...rows, ...waiting.filter((r) => numberOf(r) !== null)], adoption, recorded, candidates, inspect);
  const toCreate = rows.filter((r) => numberOf(r) === null && !matched.has(r.tag));

  const entries = new Map();
  for (const row of rows) {
    const number = numberOf(row) ?? matched.get(row.tag)?.candidate.number;
    if (number !== undefined) entries.set(row.tag, { number, body: priorBody(row.tag, number), title: row.title });
  }
  const taken = new Set([...entries.values()].map((e) => e.number));
  const adopted = new Set(adoption.rows.map((r) => r.number));
  for (const row of waiting) {
    const number = numberOf(row);
    if (number !== null) {
      const found = matched.get(row.tag);
      const original = found !== undefined && matchesDigests(specs.get(row.tag), found.facts, found.candidate) ? found.facts.body : null;
      entries.set(row.tag, { number, body: priorBody(row.tag, number) ?? original, title: row.title });
      continue;
    }
    // A new row that an earlier run created keeps its issue, as a parked row of `deploy` does.
    const earlier = priorEntryFor(row, recorded);
    if (earlier !== undefined && !adopted.has(earlier.number) && !taken.has(earlier.number))
      entries.set(row.tag, { number: earlier.number, body: earlier.body, title: earlier.title });
  }

  const writable = rows.filter((row) => {
    const found = matched.get(row.tag);
    return (
      numberOf(row) !== null &&
      found !== undefined &&
      found.candidate.state === "open" &&
      entries.get(row.tag).body === null &&
      matchesDigests(specs.get(row.tag), found.facts, found.candidate)
    );
  });
  const missing = missingLabels(
    APPLIED.filter((name) => toCreate.some((r) => appliedLabels(r).includes(name)) || writable.some((r) => specs.get(r.tag).add.includes(name))),
  );

  const numbers = new Map(rows.flatMap((r) => (entries.has(r.tag) ? [[r.tag, entries.get(r.tag).number]] : [])));
  const live = splitDescription(milestone.description ?? "");
  // With a row still to create, no earlier run can have written the block, because the block holds every row's number.
  const written = toCreate.length === 0 && endsInBlock(live.head, rewriteTags(plan.waves, numbers));
  if (!written && live.head.split("\n").some((line) => line.startsWith(WAVE_LINE)))
    throw stop(`The description of milestone #${milestoneNumber} already holds a "${WAVE_LINE.trimEnd()}" line, so adopt writes nothing. Remove it and run again.`);

  // `adopted` is what `reconcile` asks for, so only a clean save adds it, and `prior` carries it and any other key forward.
  const persist = (clean = false) =>
    writeRecord(recordFile, {
      ...prior,
      milestone: milestoneNumber,
      clean,
      issues: Object.fromEntries(plan.issues.filter((i) => entries.has(i.tag)).map((i) => [i.tag, entries.get(i.tag)])),
      ...(clean ? { adopted: true } : {}),
    });

  // Writes.
  persist();
  ensureLabels(missing);
  const createdTags = new Set();
  for (const row of toCreate) {
    const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
    entries.set(row.tag, { number: created.number, body: row.body, title: row.title });
    numbers.set(row.tag, created.number);
    createdTags.add(row.tag);
    persist();
  }

  const status = new Map();
  const reds = new Map();
  const holds = [];
  const warnings = [];
  for (const row of rows.filter((r) => numberOf(r) !== null)) {
    const spec = specs.get(row.tag);
    const entry = entries.get(row.tag);
    const candidate = candidates.find((c) => c.number === entry.number);
    const found = matched.get(row.tag);
    const leave = (state, why) => {
      status.set(row.tag, state);
      reds.set(row.tag, `${RED} Issue #${entry.number}: ${why}, so adopt does not write it.`);
    };
    if (candidate === undefined) leave("kept", "it is no longer in the milestone");
    else if (candidate.state === "closed") leave("closed", "it is closed");
    else if (found === undefined) leave("kept", "it holds text from an account without write access");
    else {
      const target = rewriteTags(row.body, numbers);
      if (entry.body !== null) status.set(row.tag, "matched");
      else if (holdsTarget(spec, row, found.facts, candidate, target)) {
        entry.body = target;
        status.set(row.tag, "matched");
      } else if (matchesDigests(spec, found.facts, candidate)) {
        writeIssue({ spec, row, facts: found.facts, candidate, target, permissions });
        entry.body = target;
        persist();
        status.set(row.tag, "written");
      } else {
        leave("kept", "its title, body or labels changed since the plan was made");
        continue;
      }
      // A kept row's body is never written, so a tag in it is not the run's to clear.
      if (spec.action !== "keep") holds.push({ where: `issue #${entry.number}`, text: target });
    }
  }

  for (const row of rows.filter((r) => numberOf(r) === null)) {
    const entry = entries.get(row.tag);
    const target = rewriteTags(row.body, numbers);
    const made = createdTags.has(row.tag);
    const text = made ? row.body : matched.get(row.tag).facts.body;
    const where = `issue #${entry.number}`;
    if (!made && matched.get(row.tag).candidate.state === "closed") {
      status.set(row.tag, "closed");
      reds.set(row.tag, `${RED} Issue #${entry.number}: it is closed, so adopt does not write it.`);
      warnings.push(closedWarning(entry.number, text, planTags));
    } else if (norm(text) === norm(target)) {
      entry.body = target;
      status.set(row.tag, made ? "created" : "matched");
      holds.push({ where, text: target });
    } else if ((entry.body !== null && norm(text) === norm(entry.body)) || norm(text) === norm(row.body)) {
      ghWrite(writeArgs(`issues/${entry.number}`, "PATCH"), { body: target }, row.tag);
      entry.body = target;
      persist();
      status.set(row.tag, made ? "created" : "matched");
      holds.push({ where, text: target });
    } else {
      status.set(row.tag, "kept");
      holds.push({ where, text });
    }
  }

  const block = rewriteTags(plan.waves, numbers);
  if (!endsInBlock(live.head, block))
    ghWrite(writeArgs(`milestones/${milestoneNumber}`, "PATCH"), { description: descriptionWith(live, block) }, "description patch");
  holds.push({ where: "the milestone description", text: block });

  for (const row of rows) {
    const spec = specs.get(row.tag);
    const state = status.get(row.tag);
    // A `keep` row's issue keeps its own text, and an existing issue that was left alone takes no comment either.
    if (row.handChecks === "" || spec.action === "keep" || state === "closed" || (spec.number !== null && state === "kept")) continue;
    const comments = createdTags.has(row.tag) ? [] : matched.get(row.tag).facts.comments;
    const number = entries.get(row.tag).number;
    const text = rewriteTags(row.handChecks, numbers);
    postHandChecks(number, text, comments, permissions);
    holds.push({ where: `the hand checks comment of issue #${number}`, text });
  }

  const remaining = holds.flatMap((h) => findTags(h.text, planTags).map((f) => `deploy: plan tag ${f.tag} is left in ${h.where}, line ${f.line}\n`));
  persist(remaining.length === 0);

  const red = plan.issues.flatMap((i) => {
    if (!parked.has(i.tag)) return reds.has(i.tag) ? [reds.get(i.tag)] : [];
    const asked = specs.get(i.tag).questions.map(oneLine).join(" ");
    return [`${RED} ${i.tag} ${oneLine(i.title)}: ${asked || NO_QUESTION}`];
  });
  const printed = plan.issues.map((i) => {
    const state = parked.has(i.tag) ? "parked" : skipped.has(i.tag) ? "skipped" : status.get(i.tag);
    return `${i.tag}\t${entries.get(i.tag)?.number ?? ""}\t${state}\n`;
  });
  process.stdout.write(`${red.map((l) => `${l}\n`).join("")}${printed.join("")}${remaining.length === 0 ? "clean\n" : ""}`);
  process.stderr.write(warnings.join("") + remaining.join(""));
  return remaining.length === 0 ? 0 : 4;
}

module.exports = { runAdopt, matchAdopted, awaitsFirstWrite, holdsTarget, writeIssue };
