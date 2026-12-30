"use strict";

const path = require("node:path");
const { labelDigest } = require("./adoption.js");
const {
  DeployError,
  USAGE,
  APPLIED,
  NO_QUESTION,
  RED,
  stop,
  settleRow,
  sha256,
  parseFlags,
  ghWrite,
  atIssue,
  writeArgs,
  hasNumber,
  readMilestones,
  readIssues,
  readExamined,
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
  createMilestone,
  missingLabels,
  ensureLabels,
  loadPlan,
} = require("./lib/deploy-core.js");
const { WAVE_LINE } = require("./plan-file.js");
const { normBody: norm, oneLine, foldPath: fold } = require("./lib/text.js");

// No suite comment opens so, and the driver's triage reads from it that the body replaces the comment's text.
const ORIGINAL = "Original text of this issue. The issue body replaces it.";
// GitHub refuses a longer comment.
const COMMENT_LIMIT = 65536;
const originalComment = (body) => `${ORIGINAL}\n\n${body}`;
// The original is one comment, so an issue whose original does not fit is left unwritten rather than replaced with no copy of its text.
const tooLong = (spec, facts) => spec.action !== "keep" && [...originalComment(facts.body)].length > COMMENT_LIMIT;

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

// The heading of a row that was parked or dropped holds its labels once it is answered, while its adoption entry was written with none. An entry that names a label change is what the approved plan shows, so only one that names none takes it from the heading. A heading with no suite label changes none, and with no risk label there the live one stays, as for an authored row.
function firstWriteSpec(spec, row, names) {
  if (spec.add.length > 0 || spec.remove.length > 0) return spec;
  const wanted = appliedLabels(row);
  if (wanted.length === 0) return spec;
  const has = names.map((n) => n.toLowerCase());
  const rated = wanted.some((n) => n.startsWith("risk:"));
  return {
    ...spec,
    add: wanted.filter((n) => !has.includes(n)),
    remove: APPLIED.filter((n) => has.includes(n) && !wanted.includes(n) && (n === "ui" || rated)),
  };
}

// The entry each row is written by, in `adopt` and `update` alike, so one plan gives the same labels in both.
function firstWriteSpecs(rows, specs, matched) {
  return new Map(
    rows.flatMap((row) => {
      const spec = specs.get(row.tag);
      if (spec === undefined) return [];
      const found = matched.get(row.tag);
      const asIs = spec.number === null || found === undefined;
      return [[row.tag, asIs ? spec : firstWriteSpec(spec, row, labelNames(found.candidate))]];
    }),
  );
}

// A write replaces the recorded body of a row that rewrites it, so a record that still holds the original body is that of a row with no write.
const holdsOriginal = (spec, base) => spec.action !== "keep" && base !== null && sha256(base) === spec.digests.body;

// A row whose record still holds the original body of an untouched issue was parked or skipped at adopt time, so it has had no write. A kept row's record holds that body after its write too, so only one whose entry is still marked `due` counts, or a label a person removed since would come back.
const awaitsFirstWrite = (spec, due, base, facts, candidate) =>
  spec !== undefined &&
  spec.number !== null &&
  (holdsOriginal(spec, base) ||
    (spec.action === "keep" && due && !labelsHold(labelNames(candidate), spec) && base !== null && sha256(base) === spec.digests.body)) &&
  matchesDigests(spec, facts, candidate);

// A write that names `milestone` moves the issue, and its reply must hold that milestone, because GitHub silently drops a milestone change from a caller without push access.
function patchIssue(number, fields, milestone, tag) {
  const args = writeArgs(`issues/${number}`, "PATCH");
  if (milestone === undefined) ghWrite(args, fields, tag);
  else ghWrite(args, { ...fields, milestone }, `${tag} (move of #${number} to milestone #${milestone})`, (v) => v?.milestone?.number === milestone);
}

// The original body goes into its comment before the edit that replaces it, so a failed comment leaves the body as it was.
function writeIssue({ spec, row, facts, candidate, target, permissions, milestone }) {
  const { number } = candidate;
  const labels = relabel(labelNames(candidate), spec);
  if (spec.action !== "keep" && facts.body.trim() !== "")
    postOnce(number, originalComment(facts.body), facts.comments, permissions, `original body comment on #${number}`);
  const fields = spec.action === "keep" ? { labels } : { title: row.title, body: target, labels };
  patchIssue(number, fields, milestone, row.tag);
}

// ---- matching

// Every issue number an adoption section names, so none of them is taken by a new row.
const listedBy = ({ rows, outside, unheld }) => [...rows.flatMap((r) => [r.number, r.of]), ...outside, ...unheld.map((u) => u.number)];

// A row that keeps a number is looked up by that number alone. Any other row is matched against the issues the adoption section does not list, so it cannot take another row's issue.
function matchAdopted(rows, adoption, recorded, candidates, inspect) {
  const specs = new Map(adoption.rows.map((r) => [r.tag, r]));
  const listed = new Set(listedBy(adoption));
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

// One plan up to its first gh call. `context` is that of `loadPlan`, shared by the plans of one manifest.
function openAdoption(file, context) {
  const loaded = loadPlan(file, context);
  if (loaded.plan.adoption === undefined)
    throw new DeployError(2, `deploy: ${fold(file)} has no adoption section, so run /milestone-feeder:create`);
  return { ...loaded, specs: pairedEntries(loaded.plan) };
}

// The record of the plan that holds the adopted milestone names that milestone or none.
function checkRecorded({ plan, prior, recordFile }) {
  const { milestoneNumber } = plan.adoption;
  if (prior !== null && prior.milestone !== null && prior.milestone !== milestoneNumber)
    throw new DeployError(2, `deploy: ${fold(recordFile)} names milestone #${prior.milestone}, not the adopted milestone #${milestoneNumber}`);
}

const noMilestone = (number) => stop(`No milestone has the number ${number}, and adopt never creates one.`);

// The issue of a row of a split adoption is read by its number, because it can sit in the adopted milestone, in the row's own or anywhere else. One GitHub no longer has answers null.
function readPlaced(number, permissions) {
  const seen = atIssue(number, () => readExamined(number, permissions, { notFound: true }));
  if (seen === null) return null;
  if (seen.item.milestone !== null && !hasNumber(seen.item.milestone))
    throw new DeployError(4, `deploy: gh api issues/${number}: the milestone of issue #${number} is not the expected shape`);
  return seen;
}

// Every read of one plan's milestone, and its writes in the function returned. `milestone` is the row's milestone, or null when the writes are to create it. `split` is set for one milestone of a split adoption: `sections` holds the adoption section of every plan, `later` is false for the adopted milestone itself and `manifest` is the path that milestone's record keeps.
function prepareAdoption(opened, { milestone, split }) {
  const { plan, prior, priorBody, parked, skipped, rows, planTags, recordFile, specs } = opened;
  const { adoption } = plan;
  const from = adoption.milestoneNumber;
  let milestoneNumber = milestone?.number ?? null;
  const numberOf = (row) => specs.get(row.tag).number;

  // Every read finishes before the first write.
  let candidates = milestone === null ? [] : readIssues(milestoneNumber);
  const permissions = split?.permissions ?? Object.create(null);
  const examineOnce = examiner(permissions);
  const placed = new Map();
  const gone = new Set();
  if (split !== undefined) {
    for (const { number } of adoption.rows) {
      if (number === null) continue;
      const seen = readPlaced(number, permissions);
      if (seen === null) gone.add(number);
      else placed.set(number, seen);
    }
    const listed = new Set(split.sections.flatMap(listedBy));
    candidates = [...candidates.filter((c) => !listed.has(c.number)), ...[...placed.values()].map((p) => p.item)];
  }
  const inspect = (c) => placed.get(c.number) ?? atIssue(c.number, () => examineOnce(c));
  const recorded = prior?.issues ?? {};
  const waiting = plan.issues.filter((i) => parked.has(i.tag) || skipped.has(i.tag));
  const matched = matchAdopted([...rows, ...waiting.filter((r) => numberOf(r) !== null)], adoption, recorded, candidates, inspect);
  const writeSpecs = firstWriteSpecs(rows, specs, matched);
  const toCreate = rows.filter((r) => numberOf(r) === null && !matched.has(r.tag));

  // Whether a split issue sits where the plan has it before or after its move.
  const inPlace = (item) => {
    const at = item.milestone?.number;
    return split === undefined || (at !== undefined && (at === from || at === milestoneNumber));
  };
  // A row that was parked when adopt first ran has had no write when its record still holds the original body or marks it for its move or its labels.
  const markOf = (number) => Object.values(recorded).find((e) => e.number === number && (e.unmoved === true || e.due === true));
  const toWrite = (row, entry) => entry.body === null || markOf(entry.number) !== undefined || holdsOriginal(specs.get(row.tag), entry.body);
  const entries = new Map();
  const ids = new Map([...placed].map(([number, p]) => [number, p.item.id]));
  for (const row of rows) {
    const number = numberOf(row) ?? matched.get(row.tag)?.candidate.number;
    if (number !== undefined) {
      // The mark and the original body stay in the record until the row is settled, so a run that stops first leaves the row for a later `adopt` or `update`.
      const { unmoved, due } = markOf(number) ?? {};
      entries.set(row.tag, { number, body: priorBody(row.tag, number), title: row.title, ...(unmoved ? { unmoved } : {}), ...(due ? { due } : {}) });
    }
    if (numberOf(row) === null && number !== undefined) ids.set(number, matched.get(row.tag).candidate.id);
  }
  const taken = new Set([...entries.values()].map((e) => e.number));
  const adopted = new Set(adoption.rows.map((r) => r.number));
  for (const row of waiting) {
    const number = numberOf(row);
    if (number !== null) {
      const found = matched.get(row.tag);
      const original =
        found !== undefined && inPlace(found.candidate) && matchesDigests(specs.get(row.tag), found.facts, found.candidate)
          ? found.facts.body
          : null;
      const body = priorBody(row.tag, number) ?? original;
      // The mark tells `reconcile` to move the issue with its first write, once the row is no longer parked.
      const unmoved = split?.later === true && body !== null && placed.get(number)?.item.milestone?.number === from;
      const due = body !== null && specs.get(row.tag).action === "keep";
      entries.set(row.tag, { number, body, title: row.title, ...(unmoved ? { unmoved: true } : {}), ...(due ? { due: true } : {}) });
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
      inPlace(found.candidate) &&
      toWrite(row, entries.get(row.tag)) &&
      matchesDigests(writeSpecs.get(row.tag), found.facts, found.candidate) &&
      !tooLong(writeSpecs.get(row.tag), found.facts)
    );
  });
  const missing = missingLabels(
    APPLIED.filter((name) => toCreate.some((r) => appliedLabels(r).includes(name)) || writable.some((r) => writeSpecs.get(r.tag).add.includes(name))),
  );

  const numbers = new Map(rows.flatMap((r) => (entries.has(r.tag) ? [[r.tag, entries.get(r.tag).number]] : [])));
  let current = splitDescription(milestone?.description ?? "");
  // A milestone the run creates holds the plan's waves until its numbers are known, so that text is the run's own to replace.
  const placeholder = split?.later === true && (milestone === null || current.head === splitDescription(plan.waves).head);
  const teamText = () => (placeholder ? { head: "", link: current.link } : current);
  // With a row still to create, no earlier run can have written the block, because the block holds every row's number.
  const written = toCreate.length === 0 && endsInBlock(teamText().head, rewriteTags(plan.waves, numbers));
  if (!written && teamText().head.split("\n").some((line) => line.startsWith(WAVE_LINE)))
    throw stop(`The description of milestone #${milestoneNumber} already holds a "${WAVE_LINE.trimEnd()}" line, so adopt writes nothing. Remove it and run again.`);

  // `adopted` is what `reconcile` asks for, so only a clean save adds it, and `prior` carries it and any other key forward.
  const persist = (clean = false) =>
    writeRecord(recordFile, {
      ...prior,
      ...(split?.manifest === undefined ? {} : { manifest: split.manifest }),
      milestone: milestoneNumber,
      clean,
      issues: Object.fromEntries(plan.issues.filter((i) => entries.has(i.tag)).map((i) => [i.tag, entries.get(i.tag)])),
      ...(clean ? { adopted: true } : {}),
    });

  // Writes.
  return () => {
    persist();
    if (milestoneNumber === null) {
      milestoneNumber = createMilestone(plan);
      current = splitDescription(plan.waves);
      persist();
    }
    ensureLabels(missing);
    const createdTags = new Set();
    for (const row of toCreate) {
      const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
      entries.set(row.tag, { number: created.number, body: row.body, title: row.title });
      numbers.set(row.tag, created.number);
      ids.set(created.number, created.id);
      createdTags.add(row.tag);
      persist();
    }

    const status = new Map();
    const reds = new Map();
    const holds = [];
    const warnings = [];
    for (const row of rows.filter((r) => numberOf(r) !== null)) {
      const spec = writeSpecs.get(row.tag);
      const entry = entries.get(row.tag);
      const settle = (body) => {
        entry.body = body;
        delete entry.unmoved;
        delete entry.due;
      };
      const candidate = candidates.find((c) => c.number === entry.number);
      const found = matched.get(row.tag);
      const at = candidate?.milestone?.number;
      const moves = split !== undefined && candidate !== undefined && at !== milestoneNumber;
      const leave = (state, why) => {
        // An issue that is left alone holds no original body for `update` to write from, as for a row that was never parked.
        if (toWrite(row, entry)) settle(null);
        const join = moves && milestoneNumber !== from ? ` or move it to milestone #${milestoneNumber} (${oneLine(plan.milestoneTitle)})` : "";
        status.set(row.tag, state);
        reds.set(row.tag, `${RED} Issue #${entry.number}: ${why}, so adopt does not write it${join}.`);
      };
      if (candidate === undefined) leave("kept", "it is no longer in the milestone");
      else if (!inPlace(candidate)) leave("kept", at === undefined ? "it is in no milestone" : `it is in milestone #${at}`);
      else if (candidate.state === "closed") leave("closed", "it is closed");
      else if (found === undefined) leave("kept", "it holds text from an account without write access");
      else {
        const target = rewriteTags(row.body, numbers);
        const milestone = moves ? milestoneNumber : undefined;
        if (!toWrite(row, entry)) status.set(row.tag, "matched");
        else if (!moves && holdsTarget(spec, row, found.facts, candidate, target)) {
          settle(target);
          status.set(row.tag, "matched");
        } else if (matchesDigests(spec, found.facts, candidate)) {
          // An issue that already holds the text and labels of its row has only its move left.
          if (holdsTarget(spec, row, found.facts, candidate, target)) patchIssue(entry.number, {}, milestone, row.tag);
          else if (tooLong(spec, found.facts)) {
            leave("kept", "its original body is too long for one comment");
            continue;
          } else writeIssue({ spec, row, facts: found.facts, candidate, target, permissions, milestone });
          settle(target);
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
      const made = createdTags.has(row.tag);
      const live = made ? row.body : matched.get(row.tag).facts.body;
      const closed = !made && matched.get(row.tag).candidate.state === "closed";
      const settled = settleRow({ row, entry, live, closed, made, numbers, persist });
      status.set(row.tag, settled.status);
      if (!closed) holds.push(settled.hold);
      else {
        reds.set(row.tag, `${RED} Issue #${entry.number}: it is closed, so adopt does not write it.`);
        warnings.push(closedWarning(entry.number, live, planTags));
      }
    }

    const block = rewriteTags(plan.waves, numbers);
    if (!endsInBlock(current.head, block))
      ghWrite(writeArgs(`milestones/${milestoneNumber}`, "PATCH"), { description: descriptionWith(teamText(), block) }, "description patch");
    holds.push({ where: "the milestone description", text: block });

    for (const row of rows) {
      const spec = writeSpecs.get(row.tag);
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
    const red = plan.issues.flatMap((i) => {
      if (!parked.has(i.tag)) return reds.has(i.tag) ? [reds.get(i.tag)] : [];
      // The plan of a split adoption already holds the question of a parked row.
      if (split !== undefined) return [];
      const asked = specs.get(i.tag).questions.map(oneLine).join(" ");
      return [`${RED} ${i.tag} ${oneLine(i.title)}: ${asked || NO_QUESTION}`];
    });
    const printed = plan.issues.map((i) => {
      const state = parked.has(i.tag) ? "parked" : skipped.has(i.tag) ? "skipped" : status.get(i.tag);
      return `${i.tag}\t${entries.get(i.tag)?.number ?? ""}\t${state}\n`;
    });
    return {
      red: red.map((l) => `${l}\n`).join(""),
      rows: printed.join(""),
      warnings: warnings.join(""),
      remaining,
      ids,
      gone,
      // The record is saved clean only when `clean` is asked for and no plan tag is left.
      save: (clean) => persist(clean && remaining.length === 0),
    };
  };
}

// `runManifest` runs the split adoption of a roadmap manifest. A plan file whose record names one is resumed through it.
function runAdopt(args, runManifest) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 1 || positionals[0] === "") throw new DeployError(2, USAGE);
  const file = positionals[0];
  if (path.basename(file).startsWith("roadmap-")) return runManifest(file);
  const opened = openAdoption(file);
  if (typeof opened.prior?.manifest === "string") return runManifest(opened.prior.manifest);
  checkRecorded(opened);
  const { milestoneNumber } = opened.plan.adoption;
  const milestone = readMilestones().find((m) => m.number === milestoneNumber);
  if (milestone === undefined) throw noMilestone(milestoneNumber);
  const done = prepareAdoption(opened, { milestone })();
  done.save(true);
  const clean = done.remaining.length === 0;
  process.stdout.write(`${done.red}${done.rows}${clean ? "clean\n" : ""}`);
  process.stderr.write(done.warnings + done.remaining.join(""));
  return clean ? 0 : 4;
}

module.exports = {
  runAdopt,
  adoptionSteps: { openAdoption, checkRecorded, noMilestone, prepareAdoption },
  labelsHold,
  listedBy,
  matchAdopted,
  matchesDigests,
  tooLong,
  firstWriteSpecs,
  awaitsFirstWrite,
  holdsTarget,
  patchIssue,
  writeIssue,
};
