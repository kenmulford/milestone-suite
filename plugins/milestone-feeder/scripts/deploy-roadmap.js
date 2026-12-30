"use strict";

// `deployPlan` is passed in by deploy.js: this file is required by deploy.js, so requiring it back would be a cycle.

const fs = require("node:fs");
const path = require("node:path");
const epicOrder = require("../contracts/md-epic-order.js");
const { parseManifest, renderManifest, normalize } = require("./roadmap.js");
const {
  DeployError,
  API,
  PLAN_NAME,
  atIssue,
  checkConfig,
  LINK_CAP,
  createIssue,
  ensureLabels,
  findLabeledParent,
  gh,
  ghPages,
  ghWrite,
  hasNumber,
  isUndeployed,
  missingLabels,
  parsePlanFile,
  readablePlan,
  readMilestones,
  readRecord,
  recordPath,
  refuseAdoption,
  resolveMilestone,
  sortRows,
  stop,
  writeArgs,
  writeText,
} = require("./lib/deploy-core.js");
const { normBody: norm, oneLine, foldPath: fold, readText } = require("./lib/text.js");

const ROADMAP_NAME = /^roadmap-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const PLAN_PATH = /^\.milestone-feeder\/(plan-[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/;

// The manifest is read through roadmap.js only; a rejection prints what `roadmap.js parse` prints.
function readManifest(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    throw new DeployError(2, `roadmap: cannot read manifest ${fold(file)}`);
  }
  try {
    return parseManifest(text, file);
  } catch (err) {
    if (err && err.name === "RoadmapError") throw new DeployError(2, `roadmap: ${err.message}`);
    throw err;
  }
}

const positionOf = (entry) => `deploy: build-order position ${entry.position}`;

// A throw that is no DeployError ends the run with exit 4 under its milestone's position.
function requireDeployError(entry, err) {
  if (!(err instanceof DeployError)) throw new DeployError(4, `${positionOf(entry)}: ${oneLine(err.message)}`);
}

const atLines = (entry, text) =>
  text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((line) => `${positionOf(entry)}: ${oneLine(line.replace(/^deploy: /, ""))}`);

// One entry per milestone in build order, each with its plan file path checked before the first deploy.
function roadmapEntries(manifest) {
  return [...manifest.milestones]
    .sort((a, b) => a.position - b.position)
    .map((m) => {
      const where = positionOf(m);
      if (m.planFile === "pending") throw new DeployError(4, `${where} has no plan file`);
      const found = PLAN_PATH.exec(m.planFile);
      if (found === null)
        throw new DeployError(2, `${where}: the plan file must be .milestone-feeder/plan-<slug>.md: ${oneLine(m.planFile)}`);
      if (!fs.existsSync(m.planFile)) throw new DeployError(4, `${where} has no plan file: ${m.planFile}`);
      return { position: m.position, planFile: m.planFile, slug: PLAN_NAME.exec(found[1])[1] };
    });
}

// Each milestone is deployed by the single-plan deploy, so its rows and exit code come back whole and a complete record writes nothing. A failure keeps its exit code and each of its lines, prefixed with the position.
function deployEntry(entry, context, deployPlan) {
  const where = positionOf(entry);
  let r;
  try {
    r = deployPlan(entry.planFile, undefined, context);
  } catch (err) {
    requireDeployError(entry, err);
    r = { code: err.code, out: err.out, err: `${err.warnings}${err.message === "" ? "" : `${err.message}\n`}`, adoptable: err.adoptable };
  }
  if (r.code === 0) return { rows: r.out.split("\n").filter((l) => l !== "" && l !== "clean"), ids: r.ids, warnings: r.err };
  const lines =
    r.code === 3 && r.adoptable.length > 0
      ? r.adoptable.map(
          (m) => `${where}: milestone #${m.number} (${m.state}) has the plan's exact title. Run first: deploy.js deploy ${entry.planFile} --adopt-milestone ${m.number}`,
        )
      : atLines(entry, `${r.out}${r.err}`);
  throw new DeployError(r.code, lines.length > 0 ? lines.join("\n") : `${where}: the deploy failed`);
}

// The issues of the record in its own order, so the first of every milestone can come first. A parked or skipped row keeps its entry in the record to stay held, but its issue is no child of the parent.
function recordedMilestone(entry) {
  const record = readRecord(recordPath(entry.slug));
  if (record === null || record.milestone === null)
    throw new DeployError(4, `${positionOf(entry)}: the deploy record of ${entry.planFile} holds no milestone number`);
  const built = new Set(sortRows(parsePlanFile(entry.planFile)).rows.map((r) => r.tag));
  return { number: record.milestone, issues: Object.entries(record.issues).filter(([tag]) => built.has(tag)).map(([, e]) => e.number) };
}

// The first issue of every milestone in manifest order, then the rest milestone by milestone.
function orderChildren(lists) {
  const ordered = [...lists.map((l) => l[0]).filter((n) => n !== undefined), ...lists.flatMap((l) => l.slice(1))];
  return [...new Set(ordered)];
}

// A 404 answers that the issue has no parent; any other failure is not an answer.
function parentOf(n) {
  const value = atIssue(n, () => gh(["api", `${API}issues/${n}/parent`], { check: hasNumber, what: `gh api issues/${n}/parent`, notFound: true }));
  return value === null ? null : value.number;
}

// Links the children up to the cap and returns how many were left out. The parent's own links are read once and count toward the cap. `ids` holds the id of each child's issue, as the deploys read or created it.
function linkChildren(parent, ordered, fetchExisting, ids) {
  if (ordered.length === 0) return 0;
  const existing = new Set(
    fetchExisting ? ghPages(`issues/${parent}/sub_issues`, hasNumber, `gh api issues/${parent}/sub_issues`).map((i) => i.number) : [],
  );
  let count = existing.size;
  let left = 0;
  for (const child of ordered) {
    if (existing.has(child)) continue;
    if (count >= LINK_CAP) {
      left++;
      continue;
    }
    const other = parentOf(child);
    if (other === parent) {
      count++;
      continue;
    }
    if (other !== null) {
      process.stderr.write(`deploy: #${child} already has parent #${other}, so it is not linked to parent #${parent}\n`);
      continue;
    }
    const id = ids.get(child);
    if (!Number.isSafeInteger(id) || id <= 0) throw new DeployError(4, `deploy: #${child} has no issue id to link`);
    ghWrite(["api", `${API}issues/${parent}/sub_issues`, "--method", "POST", "-F", `sub_issue_id=${id}`], {}, `link #${child} to parent #${parent}`);
    count++;
  }
  return left;
}

// Written last, from a fresh read of the manifest, so a manifest with a receipt always has a finished parent.
function writeReceipt(file, parent) {
  const fresh = readManifest(file);
  if (fresh.parentIssue === parent) return;
  const text = renderManifest(normalize({ ...fresh, parentIssue: parent }));
  writeText(file, text);
}

// The checks of a manifest that both forms make before their first gh call.
function openManifest(file) {
  const manifest = readManifest(file);
  for (const [key, label] of [["parentTitle", "Parent title:"], ["parentIntro", "Parent intro:"]])
    if (manifest[key] === undefined) throw new DeployError(2, `deploy: the manifest has no ${label} value`);
  // The driver reads the parent's block, so an intro that hides it (an open fence or comment) is refused before any write.
  let probe;
  try {
    probe = epicOrder.parse(`${manifest.parentIntro}\n\n${epicOrder.render([1])}`);
  } catch {
    probe = null;
  }
  if (probe === null || probe.length !== 1 || probe[0] !== 1)
    throw new DeployError(2, "deploy: Parent intro: hides the md-epic-order block, which the driver cannot read");
  checkConfig();
  return { manifest, entries: roadmapEntries(manifest) };
}

// The parent with its block, then its links and last the receipt. `closed` makes the error for a parent that is closed.
function writeParent(file, manifest, { numbers, lists, ids }, closed) {
  let block;
  try {
    block = epicOrder.render(numbers);
  } catch (err) {
    throw new DeployError(4, `deploy: cannot render the md-epic-order block: ${oneLine(err.message)}`);
  }
  const body = `${manifest.parentIntro}\n\n${block}`;
  const found = findLabeledParent("md-epic", manifest.parentIssue, manifest.parentTitle);
  if (found !== null && found.state === "closed") {
    process.stdout.write(`parent\t${found.number}\tclosed\n`);
    throw closed(found.number);
  }
  let parent;
  let status;
  if (found === null) {
    ensureLabels(missingLabels(["md-epic"]));
    parent = createIssue({ title: manifest.parentTitle, body, labels: ["md-epic"] }, "parent create").number;
    status = "created";
  } else {
    parent = found.number;
    status = "matched";
    if (norm(found.body) !== norm(body)) ghWrite(writeArgs(`issues/${parent}`, "PATCH"), { body }, `parent body (issue #${parent})`);
  }
  const left = linkChildren(parent, orderChildren(lists), found !== null, ids);
  writeReceipt(file, parent);
  return `${left > 0 ? `${left} left out\n` : ""}parent\t${parent}\t${status}\nclean\n`;
}

function runRoadmapDeploy(file, adopt, deployPlan) {
  if (adopt !== undefined) throw new DeployError(2, "deploy: --adopt-milestone names one milestone, so it cannot be used with a manifest");
  const { manifest, entries } = openManifest(file);
  for (const entry of entries) {
    const plan = readablePlan(entry.planFile);
    if (plan !== null) refuseAdoption(entry.planFile, plan);
  }

  const lists = [];
  const numbers = [];
  const ids = new Map();
  const context = { checked: true };
  for (const entry of entries) {
    const done = deployEntry(entry, context, deployPlan);
    process.stdout.write(`milestone\t${entry.position}\t${entry.planFile}\n${done.rows.map((l) => `${l}\n`).join("")}`);
    process.stderr.write(done.warnings);
    for (const [number, id] of done.ids) ids.set(number, id);
    const recorded = recordedMilestone(entry);
    numbers.push(recorded.number);
    lists.push(recorded.issues);
  }

  const closed = (n) => new DeployError(4, `deploy: parent #${n} is closed; it is not reopened and gets no write`);
  process.stdout.write(writeParent(file, manifest, { numbers, lists, ids }, closed));
  return 0;
}

// ---- the split adoption

// A failure keeps its exit code and each line of its message, prefixed with the position. A 🔴 line is printed from `out`, so it keeps its start.
function atPosition(entry, fn) {
  try {
    return fn();
  } catch (err) {
    requireDeployError(entry, err);
    if (err.message === "") throw err;
    throw new DeployError(err.code, atLines(entry, err.message).join("\n"));
  }
}

// The milestone a later plan's record names, or the empty one a killed create left, or null for one to create. The number the plan file reports is left out, because it can be the adopted milestone's.
function laterMilestone(entry, { plan, prior }, milestones) {
  try {
    return resolveMilestone({ ...plan, milestoneNumber: undefined }, prior, milestones, undefined).milestone;
  } catch (err) {
    if (!(err instanceof DeployError) || err.code !== 3) throw err;
    const named = err.adoptable.map((m) => `#${m.number} (${m.state})`).join(", ");
    throw stop(
      `Build-order position ${entry.position}: milestone ${named} has the exact title of ${entry.planFile}, and its deploy record does not name it, so adopt writes nothing. Rename it and run again.`,
    );
  }
}

// An adopted milestone that was split: the first in build order is the existing one, and the others are created. Every plan file is read, then every milestone resolved and every issue read, before the first write. The steps of one plan are deploy-adopt.js's, passed in as `deployPlan` is.
function runRoadmapAdopt(file, { openAdoption, checkRecorded, noMilestone, prepareAdoption }) {
  const { manifest, entries } = openManifest(file);
  const context = { checked: true };
  const opened = entries.map((entry) => openAdoption(entry.planFile, context));
  const named = [...new Set(opened.map((o) => o.plan.adoption.milestoneNumber))];
  if (named.length > 1)
    throw new DeployError(2, `deploy: the adoption sections name different milestone numbers: ${named.map((n) => `#${n}`).join(", ")}`);
  checkRecorded(opened[0]);

  const milestones = atPosition(entries[0], readMilestones);
  const existing = milestones.find((m) => m.number === named[0]);
  if (existing === undefined) throw noMilestone(named[0]);
  const resolved = entries.map((entry, at) => (at === 0 ? existing : atPosition(entry, () => laterMilestone(entry, opened[at], milestones))));
  const taken = new Set();
  for (const [at, milestone] of resolved.entries()) {
    if (milestone === null) continue;
    if (taken.has(milestone.number))
      throw new DeployError(
        2,
        `${positionOf(entries[at])}: the deploy record of ${entries[at].planFile} names milestone #${milestone.number}, which an earlier position holds`,
      );
    taken.add(milestone.number);
  }

  const sections = opened.map((o) => o.plan.adoption);
  const permissions = Object.create(null);
  const manifestPath = fold(path.relative(process.cwd(), path.resolve(file)));
  const writes = entries.map((entry, at) =>
    atPosition(entry, () =>
      prepareAdoption(opened[at], {
        milestone: resolved[at],
        split: { sections, permissions, later: at > 0, manifest: at === 0 ? manifestPath : undefined },
      }),
    ),
  );

  const lists = [];
  const numbers = [];
  const ids = new Map();
  let finishFirst;
  for (const [at, entry] of entries.entries()) {
    const done = atPosition(entry, writes[at]);
    process.stdout.write(`milestone\t${entry.position}\t${entry.planFile}\n${done.red}${done.rows}`);
    process.stderr.write(done.warnings);
    // The record of the adopted milestone is saved clean only after the parent, so a run stopped before then reads as unfinished.
    atPosition(entry, () => done.save(at > 0));
    if (done.remaining.length > 0)
      atPosition(entry, () => {
        throw new DeployError(4, done.remaining.join(""));
      });
    if (at === 0) finishFirst = () => done.save(true);
    for (const [number, id] of done.ids) ids.set(number, id);
    const recorded = recordedMilestone(entry);
    numbers.push(recorded.number);
    // A deleted issue stays in its record, and GitHub has nothing of it to link.
    lists.push(recorded.issues.filter((n) => !done.gone.has(n)));
  }

  const closed = (n) => stop(`Parent #${n} is closed, so adopt does not write it. Reopen it and run again.`, 4);
  const report = writeParent(file, manifest, { numbers, lists, ids }, closed);
  finishFirst();
  process.stdout.write(report);
  return 0;
}

// A manifest is undeployed when it has no receipt, a plan file it names is undeployed, or parse rejects it; every plan file it names is hidden from the list. One that names a plan that adopts issues is not listed, because its deploy refuses it.
function pendingRoadmaps(dir, entries) {
  const open = [];
  const named = new Set();
  for (const name of entries.filter((e) => e.isFile() && ROADMAP_NAME.test(e.name)).map((e) => e.name)) {
    let manifest;
    try {
      manifest = readManifest(path.join(dir, name));
    } catch (err) {
      if (!(err instanceof DeployError)) throw err;
      open.push(name);
      continue;
    }
    let undeployed = manifest.parentIssue === undefined;
    let adopts = false;
    for (const m of manifest.milestones) {
      const found = PLAN_PATH.exec(m.planFile);
      if (found === null) {
        undeployed = true;
        continue;
      }
      named.add(found[1]);
      if (readablePlan(path.join(dir, found[1]))?.adoption !== undefined) adopts = true;
      if (!undeployed && isUndeployed(dir, found[1], PLAN_NAME.exec(found[1])[1])) undeployed = true;
    }
    if (undeployed && !adopts) open.push(name);
  }
  return { open, named };
}

module.exports = { readManifest, runRoadmapDeploy, runRoadmapAdopt, deployEntry, pendingRoadmaps };
