"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const { labelsHold, listedBy, matchAdopted, matchesDigests, tooLong, firstWriteSpec, awaitsFirstWrite, holdsTarget, patchIssue, writeIssue } = require("./deploy-adopt.js");
const { readManifest } = require("./deploy-roadmap.js");
const {
  DeployError,
  USAGE,
  APPLIED,
  RED,
  stop,
  appliedLabels,
  closedWarning,
  createIssue,
  crossRefs,
  ensureLabels,
  examiner,
  findTags,
  ghWrite,
  labelNames,
  loadPlan,
  matchRows,
  missingLabels,
  parseFlags,
  priorEntryFor,
  readablePlan,
  readIssues,
  readMilestones,
  resolveMilestone,
  rewriteTags,
  withRepo,
  writeArgs,
  writeRecord,
} = require("./lib/deploy-core.js");
const { spawnTool } = require("./lib/spawn.js");
const { normBody: norm, oneLine, foldPath: fold, isObject } = require("./lib/text.js");

const withNewline = (text) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);
const sameBody = (a, b) => norm(a) === norm(b);
// A stray is only listed, so a label list of another shape reads as holding no `bug`, where `labelNames` would end the run.
const isBug = (issue) => Array.isArray(issue.labels) && issue.labels.some((l) => (isObject(l) ? l.name : l) === "bug");

// The one place reconcile starts git. The merge and the diff read files of the run folder only.
const startGit = (args, cwd) => spawnTool("git", args, { cwd });

// <run> is a UTC stamp, as in the plan skill; a run folder that is a link is never written through.
function makeRunFolder() {
  try {
    const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
    const dir = path.join(runtimeDir("feeder", process.cwd()), stamp);
    try {
      fs.mkdirSync(dir);
    } catch (err) {
      if (err.code !== "EEXIST" || !fs.lstatSync(dir).isDirectory()) throw err;
    }
    return dir;
  } catch (err) {
    throw new DeployError(4, `deploy: cannot make the run folder: ${oneLine(err.message)}`);
  }
}

// Each call writes its bodies into the one run folder, made on the first call, with the BOM removed, CRLF changed to LF and trailing newlines replaced by one LF.
function bodyWriter() {
  let dir = null;
  return (files) => {
    if (dir === null) dir = makeRunFolder();
    try {
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), `${norm(text)}\n`);
    } catch {
      throw new DeployError(4, `deploy: cannot write ${fold(dir)}`);
    }
    return dir;
  };
}

// The files differ when git diff --no-index exits 1; any other exit stops the run before the write it belongs to.
function diffOf(dir) {
  const r = startGit(
    ["-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "--no-index", "--no-color", "--no-ext-diff", "--", "live.md", "plan.md"],
    dir,
  );
  if (r.status !== 1) throw new DeployError(4, `deploy: git diff exited ${r.status}`);
  return withNewline(r.stdout.replace(/\r/g, ""));
}

// Only exit 0 is a clean merge; a conflict count, a git error and a signal all keep the live body.
function mergeOf(dir) {
  const r = startGit(["merge-file", "-p", "-L", "live", "-L", "base", "-L", "plan", "live.md", "base.md", "plan.md"], dir);
  return r.status === 0 ? r.stdout : null;
}

// loadPlan cuts the hand checks out of every row and update posts no comment, so a row's checks reach no issue here, and a created row would otherwise lose them with no word. A matched row warns too, because update does not read the comments and cannot tell whether create posted them.
function handChecksWarning(row, number) {
  if (row.handChecks === "") return "";
  const checks = row.handChecks
    .split("\n")
    .slice(1)
    .map((line) => oneLine(line))
    .filter((line) => line !== "")
    .join(" ");
  return `reconcile: update posts no hand-check comment, so the hand checks of issue #${number} are not posted by this run: ${checks}\n`;
}

// `repo` is set for one repo of a plan with repo groups, and the line then names it.
function milestoneOf(file, { plan, prior }, repo) {
  const milestones = readMilestones();
  // A null title matches no milestone, so only the recorded number and the plan's number can resolve: update never adopts by title.
  const resolved = resolveMilestone({ ...plan, milestoneTitle: null }, prior, milestones, undefined);
  if (resolved.milestone === null) {
    const named = oneLine(fold(file));
    const where = repo === undefined ? "" : ` in ${repo}`;
    throw stop(`No milestone resolves for ${named}${where}, and update never creates one. Run /milestone-feeder:create "${named}" first.`);
  }
  return resolved.milestone.number;
}

// An open issue of the milestone that no row holds is reported, except a filed bug.
function straysOf(candidates, held, inspect) {
  return candidates
    .filter((c) => c.state === "open" && !held.has(c.number) && !isBug(c))
    .map((c) => {
      const seen = inspect(c);
      return `${RED} Issue #${c.number}${seen.outside ? "" : ` ${oneLine(seen.facts.title)}`}: open in the milestone, and the plan no longer holds it.`;
    });
}

// A repo the record holds and the plan no longer lists has no rows, so each open issue of its recorded milestone is a stray. It is only read, and a failed read is one red line, because a removed repo may be gone or closed to this account and would otherwise end every later run. GitHub's names are case-insensitive, so a repo the record spells in another case is still listed.
function removedRepoLines(record, repos) {
  const listed = new Set(repos.map((u) => u.repo.toLowerCase()));
  let out = "";
  for (const [repo, entry] of Object.entries(record.repos)) {
    if (listed.has(repo.toLowerCase()) || entry.milestone === null) continue;
    let red;
    try {
      red = withRepo(repo, () => straysOf(readIssues(entry.milestone), new Set(), examiner(Object.create(null))));
    } catch (err) {
      if (!(err instanceof DeployError)) throw err;
      red = [`${RED} ${repo}: the plan no longer holds this repo, and its open issues cannot be read: ${oneLine(err.message)}`];
    }
    if (red.length > 0) out += `repo\t${repo}\n${red.map((l) => `${l}\n`).join("")}`;
  }
  return out;
}

function runReconcile(args) {
  const { positionals } = parseFlags(args, {});
  if (positionals.length !== 1 || positionals[0] === "") throw new DeployError(2, USAGE);
  const file = positionals[0];
  const loaded = loadPlan(file, { repoGroups: true });
  if (loaded.repos !== undefined) return reconcileRepos(file, loaded);
  // `adopted` and not `clean`, because an update saves `clean` false while it runs.
  const { adoption } = loaded.plan;
  if (adoption !== undefined && loaded.prior?.adopted !== true)
    throw stop(
      `The adoption of ${oneLine(fold(file))} is not finished, so update would create duplicate issues. Run /milestone-feeder:adopt ${adoption.milestoneNumber} first.`,
    );

  const warnings = [];
  const printed = reconcileUnit(loaded, {
    milestoneNumber: milestoneOf(file, loaded),
    bodies: bodyWriter(),
    warnings,
    kept: loaded.prior,
    save: (entry) => writeRecord(loaded.recordFile, entry),
  });
  process.stdout.write(printed);
  process.stderr.write(warnings.join(""));
  return 0;
}

// Each repo of a plan with repo groups is reconciled under its own scope, in `## Repos` order, and every milestone is resolved before the first write in any repo. A failure keeps what the earlier repos printed, because their writes already happened.
function reconcileRepos(file, { plan, recordFile, record, repos }) {
  const milestoneNumbers = repos.map((u) => withRepo(u.repo, () => milestoneOf(file, u, u.repo)));
  const bodies = bodyWriter();
  const warnings = [];
  let out = "";
  for (const [at, u] of repos.entries()) {
    out += `repo\t${u.repo}\n`;
    try {
      out += withRepo(u.repo, () =>
        reconcileUnit(u, {
          milestoneNumber: milestoneNumbers[at],
          bodies,
          warnings,
          cross: crossRefs(plan, repos.slice(0, at), record, u),
          // Deploy keeps other keys of a repo's entry, so they are held here too, or an entry that holds one would read as changed.
          kept: u.prior,
          save: (entry) => {
            record.repos[u.repo] = entry;
            writeRecord(recordFile, record);
          },
        }),
      );
    } catch (err) {
      if (err instanceof DeployError) {
        err.out = `${out}${err.out}`;
        err.warnings = warnings.join("");
      }
      throw err;
    }
  }
  process.stdout.write(out + removedRepoLines(record, repos));
  process.stderr.write(warnings.join(""));
  return 0;
}

// The issue numbers the adopted milestone's plans list on purpose with no row of this plan: its outside and unheld issues, and for the adopted milestone of a split everything the other plans list, because a row of theirs can still sit in it. Only that milestone's record names the manifest.
function listedElsewhere(adoption, manifest, warnings) {
  if (adoption === undefined) return [];
  const own = [...adoption.outside, ...adoption.unheld.map((u) => u.number)];
  if (typeof manifest !== "string") return own;
  let milestones;
  try {
    ({ milestones } = readManifest(manifest));
  } catch (err) {
    if (!(err instanceof DeployError)) throw err;
    warnings.push(`reconcile: ${oneLine(err.message)}, so an issue of another milestone of the split can be listed as one the plan no longer holds\n`);
    return own;
  }
  const others = milestones.flatMap((m) => {
    const section = readablePlan(m.planFile)?.adoption;
    return section?.milestoneNumber === adoption.milestoneNumber ? listedBy(section) : [];
  });
  // This plan is one of the manifest's, and a row removed from it is still a stray.
  const rowsHere = new Set(adoption.rows.map((r) => r.number));
  return [...own, ...others.filter((n) => !rowsHere.has(n))];
}

// One plan, or one repo of a plan, from its issue reads to its record entry. Answers the text to print and pushes its stderr lines onto `warnings`. `save` writes the record entry and `cross` holds the cross-repo references of a plan with repo groups.
function reconcileUnit(unit, { milestoneNumber, bodies, warnings, save, kept = {}, cross = { keys: [], numbers: new Map() } }) {
  const { plan, prior, priorBody, parked, skipped, rows, planTags } = unit;
  const tags = new Set([...planTags, ...cross.keys]);

  // Every read of this repo finishes before its first write.
  const candidates = readIssues(milestoneNumber);
  const permissions = Object.create(null);
  const inspect = examiner(permissions);
  const { adoption } = plan;
  const specs = new Map((adoption?.rows ?? []).map((r) => [r.tag, r]));
  // A row of a split adoption that was parked at adopt time is still in the adopted milestone. Only an issue nobody has touched is moved, so no other one is added.
  const unmoved = new Set(Object.values(prior?.issues ?? {}).flatMap((e) => (e.unmoved === true ? [e.number] : [])));
  const away = rows.filter((r) => {
    const number = specs.get(r.tag)?.number ?? null;
    return unmoved.has(number) && !candidates.some((c) => c.number === number);
  });
  const movers = new Set();
  if (away.length > 0) {
    const there = readIssues(adoption.milestoneNumber);
    for (const row of away) {
      const spec = specs.get(row.tag);
      const candidate = there.find((c) => c.number === spec.number);
      if (candidate === undefined || candidate.state !== "open") continue;
      const seen = inspect(candidate);
      if (seen.outside || !matchesDigests(spec, seen.facts, candidate)) continue;
      candidates.push(candidate);
      movers.add(row.tag);
    }
  }
  const matched =
    adoption === undefined
      ? matchRows(rows, prior?.issues ?? {}, candidates, inspect)
      : matchAdopted(rows, adoption, prior?.issues ?? {}, candidates, inspect);
  // An adopted issue is the team's own, so a row that holds its number is never created again, whatever became of the issue.
  const absent = new Map(
    rows.flatMap((r) => {
      const number = specs.get(r.tag)?.number ?? null;
      return matched.has(r.tag) || number === null ? [] : [[r.tag, number]];
    }),
  );
  const toCreate = rows.filter((r) => !matched.has(r.tag) && !absent.has(r.tag));
  // The numbers of the kept rows that had no write at adopt time.
  const due = new Set(Object.values(prior?.issues ?? {}).flatMap((e) => (e.due === true ? [e.number] : [])));
  // The adoption entry of each row, with the label change its first write would make.
  const writeSpecs = new Map(
    rows.flatMap((r) => {
      const spec = specs.get(r.tag);
      const found = matched.get(r.tag);
      return spec === undefined || found === undefined ? [] : [[r.tag, firstWriteSpec(spec, r, labelNames(found.candidate))]];
    }),
  );
  const firstWrites = new Set(
    rows
      .filter((r) => {
        const found = matched.get(r.tag);
        if (found === undefined || found.candidate.state !== "open") return false;
        if (movers.has(r.tag)) return true;
        const { number } = found.candidate;
        return awaitsFirstWrite(writeSpecs.get(r.tag), due.has(number), priorBody(r.tag, number), found.facts, found.candidate);
      })
      .map((r) => r.tag),
  );
  const missing = missingLabels(
    APPLIED.filter(
      (name) => toCreate.some((r) => appliedLabels(r).includes(name)) || [...firstWrites].some((tag) => writeSpecs.get(tag).add.includes(name)),
    ),
  );

  // A row the plan marks parked or dropped keeps its issue, so that number is held.
  const held = new Set([
    ...[...matched.values()].map((m) => m.candidate.number),
    ...absent.values(),
    ...listedElsewhere(adoption, prior?.manifest, warnings),
  ]);
  for (const i of plan.issues) {
    const entry = priorEntryFor(i, prior?.issues ?? {});
    if ((parked.has(i.tag) || skipped.has(i.tag)) && entry !== undefined) held.add(entry.number);
  }
  const strays = straysOf(candidates, held, inspect);

  // The mark of an issue still to be moved or labelled stays until its write, or a run that stops first would lose it.
  const mark = (moveDue, labelsDue) => ({ ...(moveDue ? { unmoved: true } : {}), ...(labelsDue ? { due: true } : {}) });
  const entries = new Map(
    Object.entries(prior?.issues ?? {}).map(([tag, e]) => [tag, { number: e.number, body: e.body, title: e.title, ...mark(e.unmoved === true, e.due === true) }]),
  );
  const titleOf = new Map(rows.map((r) => [r.tag, r.title]));
  for (const [tag, { candidate }] of matched) {
    entries.set(tag, { number: candidate.number, body: priorBody(tag, candidate.number), title: titleOf.get(tag), ...mark(movers.has(tag), due.has(candidate.number)) });
  }
  // The record file is written only when its content changes, so a run with nothing to do leaves it as it was. A title added to an entry that had none is no change by itself, because that entry matched without one; a changed title is.
  let wrote = false;
  let onDisk = prior;
  const unchanged = (next) => {
    if (onDisk === null) return false;
    const bare = (tag) => Object.hasOwn(onDisk.issues, tag) && onDisk.issues[tag].title === undefined;
    const issues = Object.fromEntries(Object.entries(next.issues).map(([tag, e]) => [tag, bare(tag) ? { ...e, title: undefined } : e]));
    return JSON.stringify({ ...next, issues }) === JSON.stringify(onDisk);
  };
  const persist = (clean) => {
    const next = { ...kept, milestone: milestoneNumber, clean, issues: Object.fromEntries(entries) };
    if (unchanged(next)) return;
    save(next);
    onDisk = next;
  };
  const midRun = () => persist(wrote ? false : (prior?.clean ?? false));

  // Writes. Every missing row is created first, so each tag rewrite sees every issue number.
  if (missing.length > 0) {
    ensureLabels(missing);
    wrote = true;
  }
  const createdTags = new Set();
  for (const row of toCreate) {
    const created = createIssue({ title: row.title, body: row.body, labels: appliedLabels(row), milestone: milestoneNumber }, row.tag);
    entries.set(row.tag, { number: created.number, body: row.body, title: row.title });
    createdTags.add(row.tag);
    wrote = true;
    midRun();
  }

  const numbers = new Map([...rows.map((r) => [r.tag, absent.get(r.tag) ?? entries.get(r.tag).number]), ...cross.numbers]);
  const report = new Map();
  const holds = [];
  const conflicts = [];
  for (const row of rows) {
    const gone = absent.get(row.tag);
    if (gone !== undefined) {
      const why = candidates.some((c) => c.number === gone) ? "holds text from an account without write access" : "is no longer in the milestone";
      report.set(row.tag, `${row.tag}\t${gone}\tkept\n`);
      conflicts.push(`${RED} ${row.tag} (issue #${gone}): the adopted issue ${why}, so update neither writes it nor creates another.`);
      continue;
    }
    const entry = entries.get(row.tag);
    const target = rewriteTags(row.body, numbers);
    const where = `issue #${entry.number}`;
    const done = (status, text, extra = "") => {
      report.set(row.tag, `${row.tag}\t${entry.number}\t${status}\n${extra}`);
      holds.push({ where, text });
    };
    const patch = (body) => {
      ghWrite(writeArgs(`issues/${entry.number}`, "PATCH"), { body }, row.tag);
      wrote = true;
    };
    if (createdTags.has(row.tag)) {
      warnings.push(handChecksWarning(row, entry.number));
      if (!sameBody(row.body, target)) patch(target);
      entry.body = target;
      midRun();
      done("created", target);
      continue;
    }
    const { candidate, facts } = matched.get(row.tag);
    const live = facts.body;
    if (candidate.state === "closed") {
      report.set(row.tag, `${row.tag}\t${entry.number}\tclosed\n`);
      warnings.push(closedWarning(entry.number, live, tags));
      continue;
    }
    warnings.push(handChecksWarning(row, entry.number));
    const planPatch = () => {
      const diff = diffOf(bodies({ "live.md": live, "plan.md": target }));
      patch(target);
      entry.body = target;
      midRun();
      done("patched", target, diff);
    };
    const base = entry.body;
    const spec = writeSpecs.get(row.tag);
    const moves = movers.has(row.tag);
    const held = firstWrites.has(row.tag) && holdsTarget(spec, row, facts, candidate, target);
    // Labels that already hold leave nothing due.
    if (spec !== undefined && labelsHold(labelNames(candidate), spec)) delete entry.due;
    if (firstWrites.has(row.tag) && !held && tooLong(spec, facts)) {
      report.set(row.tag, `${row.tag}\t${entry.number}\tkept\n`);
      conflicts.push(`${RED} ${row.tag} (${where}): its original body is too long for one comment, so update does not write it. Make the change on GitHub.`);
    } else if (firstWrites.has(row.tag) && (moves || !held)) {
      // A kept row's body is never written, so it has no diff and a tag in it is not the run's to clear.
      const keeps = spec.action === "keep";
      const diff = keeps || sameBody(live, target) ? "" : diffOf(bodies({ "live.md": live, "plan.md": target }));
      const milestone = moves ? milestoneNumber : undefined;
      if (held) patchIssue(entry.number, {}, milestone, row.tag);
      else writeIssue({ spec, row, facts, candidate, target, permissions, milestone });
      wrote = true;
      entry.body = target;
      delete entry.unmoved;
      delete entry.due;
      midRun();
      done("patched", keeps ? "" : target, diff);
    } else if (sameBody(live, target)) {
      entry.body = target;
      midRun();
      done("matched", target);
    } else if (base === null) {
      // A live body equal to the plan body before the rewrite is what create left when a kill came before its edit pass; any other is kept and the record starts from the plan.
      if (sameBody(live, row.body)) {
        planPatch();
      } else {
        entry.body = target;
        midRun();
        done("kept", live);
      }
    } else if (sameBody(live, base)) {
      planPatch();
    } else if (sameBody(target, base)) {
      done("kept", live);
    } else {
      const dir = bodies({ "live.md": live, "base.md": base, "plan.md": target });
      const merged = mergeOf(dir);
      if (merged === null) {
        conflicts.push(`${RED} ${row.tag} (${where}): the same line changed on GitHub and in the plan, so the live body is unchanged. Make the two agree.`);
        done("conflict", live, diffOf(dir));
      } else {
        if (!sameBody(merged, live)) patch(merged);
        entry.body = target;
        midRun();
        done("merged", merged, withNewline(merged));
      }
    }
  }

  const remaining = holds.flatMap((h) => findTags(h.text, tags).map((f) => `reconcile: plan tag ${f.tag} is left in ${h.where}, line ${f.line}\n`));
  persist(remaining.length === 0);
  const listed = plan.issues.map((i) => {
    if (!parked.has(i.tag) && !skipped.has(i.tag)) return report.get(i.tag);
    const entry = priorEntryFor(i, prior?.issues ?? {});
    return `${i.tag}\t${entry === undefined ? "" : entry.number}\t${parked.has(i.tag) ? "parked" : "skipped"}\n`;
  });
  warnings.push(...remaining);
  return listed.join("") + [...conflicts, ...strays].map((l) => `${l}\n`).join("");
}

module.exports = { runReconcile };
