"use strict";

const { fenceMask } = require("./lib/markdown.js");
const { CARD_URL, foldBody, oneLine, readText } = require("./lib/text.js");

// Exit 0 is a cross-repo brief or a brief with no Repos section, 1 is a section that breaks a rule of the brief, and 2 is a file that cannot be read or another argument shape. Each is one JSON line on stdout and nothing is written to stderr.
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const NAME = /^[A-Za-z0-9._-]+$/;
const CARD_LINE = /^Planning card: (.+)$/;
const USAGE = "usage: repos <brief file> --home <owner>/<name>";

class UsageError extends Error {}

// The name `.` or `..` is refused because the plan skill uses the name as a folder under its out directory.
function parseRepo(text) {
  const parts = text.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!OWNER.test(owner) || !NAME.test(name) || name === "." || name === "..") return null;
  return { owner, name };
}

// `--home <owner>/<name>` and `--home=<owner>/<name>`, with one brief file in any position.
function parseArgs(argv) {
  let file;
  let home;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--home" || arg.startsWith("--home=")) {
      if (home !== undefined) throw new UsageError(USAGE);
      if (arg !== "--home") home = arg.slice("--home=".length);
      else if (i + 1 < argv.length) home = argv[++i];
      else throw new UsageError(USAGE);
    } else if (arg.startsWith("--") || file !== undefined) {
      throw new UsageError(USAGE);
    } else {
      file = arg;
    }
  }
  if (file === undefined || home === undefined || parseRepo(home) === null) throw new UsageError(USAGE);
  return { file, home };
}

// A brief is cross-repo when its last `## ` heading outside a code fence is `## Repos`. The lines after it are returned, or null.
function reposSection(text) {
  const lines = text.split("\n");
  const inFence = fenceMask(lines);
  let last = -1;
  lines.forEach((line, i) => {
    if (!inFence[i] && line.startsWith("## ")) last = i;
  });
  if (last === -1 || lines[last].trimEnd() !== "## Repos") return null;
  return lines
    .slice(last + 1)
    .map((line) => line.trimEnd())
    .filter((line) => line !== "");
}

function parse(lines, home) {
  const repos = [];
  let card;
  for (const line of lines) {
    const bad = { stop: `Repos section line is not valid: ${line}` };
    if (CARD_LINE.test(line)) {
      if (card !== undefined) return bad;
      card = CARD_LINE.exec(line)[1];
    } else {
      const repo = card === undefined && line.startsWith("- ") ? parseRepo(line.slice(2)) : null;
      if (repo === null) return bad;
      const listed = `${repo.owner}/${repo.name}`;
      if (repos.includes(listed)) return { stop: `${listed} is listed twice in the Repos section.` };
      repos.push(listed);
    }
  }
  if (!repos.includes(home)) return { stop: `${home} is the home repo and is not listed in the Repos section.` };
  const homeOwner = home.split("/")[0];
  const foreign = repos.find((listed) => listed.split("/")[0] !== homeOwner);
  if (foreign !== undefined) {
    return { stop: `${foreign} has another owner, so GitHub cannot link its issues to the parent.` };
  }
  if (card !== undefined && !CARD_URL.test(card)) return { stop: `Planning card is not a Trello card URL: ${card}` };
  return { repos, home, planningCard: card ?? null };
}

function dispatch(argv) {
  const { file, home } = parseArgs(argv);
  let text;
  try {
    text = foldBody(readText(file));
  } catch {
    return { error: `repos: cannot read ${oneLine(file)}` };
  }
  const lines = reposSection(text);
  return lines === null ? { repos: [] } : parse(lines, home);
}

// execute returns what main prints and the exit code, so a test can run a call in its own process.
function execute(argv) {
  let result;
  try {
    result = dispatch(argv);
  } catch (err) {
    result = err instanceof UsageError ? { error: err.message } : { error: `repos: failed: ${oneLine(err && err.message)}` };
  }
  const status = result.error !== undefined ? 2 : result.stop !== undefined ? 1 : 0;
  return { status, stdout: `${oneLine(JSON.stringify(result))}\n` };
}

function main(argv) {
  const { status, stdout } = execute(argv);
  process.stdout.write(stdout);
  process.exitCode = status;
}

module.exports = { main, execute };

if (require.main === module) main(process.argv.slice(2));
