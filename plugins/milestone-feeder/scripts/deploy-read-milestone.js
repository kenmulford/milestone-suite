"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  DeployError,
  USAGE,
  FEEDER_DIR,
  PLAN_NAME,
  POSITIVE_INT,
  parseFlags,
  nonEmpty,
  readTitle,
  atIssue,
  readMilestones,
  readIssues,
  examiner,
  writerComments,
  readRecord,
  recordPath,
  parsePlanFile,
  writeText,
} = require("./lib/deploy-core.js");

const stop = (line) => new DeployError(3, "", `🔴 ${line}\n`);
const numbered = (numbers) => numbers.map((n) => `#${n}`).join(", ");

function parseReadArgs(args) {
  const { flags, positionals } = parseFlags(args, {
    "--milestone": { test: (v) => POSITIVE_INT.test(v) },
    "--title-file": { test: nonEmpty },
  });
  if (positionals.length !== 1 || positionals[0] === "" || flags.size !== 1) throw new DeployError(2, USAGE);
  const titleFile = flags.get("--title-file");
  return {
    file: positionals[0],
    number: titleFile === undefined ? Number(flags.get("--milestone")) : undefined,
    title: titleFile === undefined ? undefined : readTitle(titleFile),
  };
}

function pickMilestone(milestones, number, title) {
  const same = milestones.filter((m) => (title === undefined ? m.number === number : m.title === title));
  if (same.length === 1) return same[0];
  if (same.length === 0) throw stop(`No milestone has ${title === undefined ? `the number ${number}` : `the title "${title}"`}.`);
  throw stop(`Milestones ${numbered(same.map((m) => m.number))} have the title "${title}", so name one with --milestone <number>.`);
}

// The deploy record that holds the number, as { planFile, finished }, or null. Every record is read before one is chosen, so a bad record stops the read wherever its name sorts, and a finished record wins over an unfinished one.
function recordHolding(number) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(process.cwd(), FEEDER_DIR), { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new DeployError(2, `deploy: cannot read ${FEEDER_DIR}`);
  }
  const holding = [];
  for (const name of entries.filter((e) => e.isFile() && PLAN_NAME.test(e.name)).map((e) => e.name).sort()) {
    const record = readRecord(recordPath(PLAN_NAME.exec(name)[1]));
    if (record === null) continue;
    const planFile = `${FEEDER_DIR}/${name}`;
    let entry = record;
    if (Object.hasOwn(record, "repos")) {
      // Parsed only when some repo holds the number, so a broken plan of another milestone stops nothing.
      if (!Object.values(record.repos).some((e) => e.milestone === number)) continue;
      const { home } = parsePlanFile(planFile);
      entry = Object.hasOwn(record.repos, home) ? record.repos[home] : undefined;
    }
    // `adopted` counts as finished whatever `clean` says, because an interrupted `update` saves `clean` false on an adoption that is long done.
    if (entry?.milestone === number) holding.push({ planFile, finished: entry.clean || entry.adopted === true });
  }
  return holding.find((h) => h.finished) ?? holding[0] ?? null;
}

// `validIssue` does not check labels.
function labelNames(issue) {
  const names = Array.isArray(issue.labels) ? issue.labels.map((l) => (typeof l === "string" ? l : l?.name)) : null;
  if (names === null || !names.every((n) => typeof n === "string"))
    throw new DeployError(4, `deploy: gh api issues: the labels of issue #${issue.number} are not the expected shape`);
  return names;
}

// Writes nothing to GitHub. The one file is written after every read, so a failed read leaves none, and it holds no text of an outside issue.
function runReadMilestone(args) {
  const { file, number, title } = parseReadArgs(args);
  const milestone = pickMilestone(readMilestones(), number, title);

  const record = recordHolding(milestone.number);
  if (record?.finished)
    throw stop(
      `Milestone #${milestone.number} is already deployed from ${record.planFile}, so run /milestone-feeder:update "${record.planFile}".`,
    );
  if (record !== null) {
    process.stdout.write(`unfinished\t${record.planFile}\n`);
    return 0;
  }

  const listed = readIssues(milestone.number).sort((a, b) => a.number - b.number);
  const labels = new Map(listed.filter((i) => i.state === "open").map((i) => [i.number, labelNames(i)]));
  const permissions = Object.create(null);
  const inspect = examiner(permissions);
  const issues = [];
  const closed = [];
  const outside = [];
  const unread = [];
  for (const item of listed) {
    const n = item.number;
    const seen = atIssue(n, () => inspect(item));
    if (seen.outside) {
      outside.push(n);
      if (item.state === "open") unread.push(n);
      continue;
    }
    const { title: issueTitle, body, comments } = seen.facts;
    if (item.state === "closed") closed.push({ number: n, title: issueTitle, body, neverWritten: true });
    else issues.push({ number: n, title: issueTitle, body, labels: labels.get(n), comments: writerComments(comments, permissions) });
  }
  if (issues.length === 0) {
    const why = unread.length === 0 ? "" : `, because each open issue holds text from an account without write access: ${numbered(unread)}`;
    throw stop(`Milestone #${milestone.number} has no open issue that can be planned${why}.`);
  }

  const read = {
    milestone: { number: milestone.number, title: milestone.title, description: milestone.description ?? "" },
    issues,
    closed,
    outside,
  };
  writeText(file, `${JSON.stringify(read, null, 2)}\n`, { mkdir: true });
  const red = unread.map((n) => `🔴 Issue #${n}: holds text from an account without write access, so it is not read.\n`);
  process.stdout.write(`${red.join("")}read\t${milestone.number}\t${issues.length}\n`);
  return 0;
}

module.exports = { runReadMilestone };
