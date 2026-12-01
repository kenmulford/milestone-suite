"use strict";

const path = require("node:path");
const {
  Failure,
  authLine,
  gh,
  ghReady,
  isFolder,
  oneLine,
  printed,
  readText,
} = require("./consumer.js");

const USAGE = "usage: node provision-labels.js [--repo <dir>]";
const LABELS_FILE = path.join(__dirname, "..", "contracts", "labels.json");

function parseArgs(argv) {
  let repo = ".";
  let seen = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--repo")
      throw new Failure(`unknown argument ${argv[i]}; ${USAGE}`);
    if (seen) throw new Failure(`--repo given twice; ${USAGE}`);
    seen = true;
    const value = argv[++i];
    if (typeof value !== "string" || value === "" || value.startsWith("--"))
      throw new Failure(`--repo needs a folder; ${USAGE}`);
    repo = value;
  }
  return repo;
}

function readLabels(file) {
  let labels;
  try {
    labels = JSON.parse(readText(file));
  } catch (err) {
    throw new Failure(`cannot read ${file}: ${oneLine(err.message)}`);
  }
  const valid =
    Array.isArray(labels) &&
    labels.every(
      (l) =>
        l !== null &&
        typeof l === "object" &&
        ["name", "color", "description"].every(
          (key) => typeof l[key] === "string",
        ) &&
        l.name !== "" &&
        l.color !== "",
    );
  if (!valid)
    throw new Failure(
      `${file} must be an array of labels, each with a non-empty name and color and a description`,
    );
  return labels;
}

function listPresent(cwd) {
  const r = gh(["label", "list", "--json", "name", "--limit", "1000"], cwd);
  if (r.status !== 0)
    throw new Failure(`gh label list failed: ${oneLine(r.stderr)}`);
  // gh prints nothing, not [], for a repo with no label.
  if (r.stdout.trim() === "") return new Set();
  let list;
  try {
    list = JSON.parse(r.stdout);
  } catch {
    throw new Failure("gh label list printed invalid JSON");
  }
  if (
    !Array.isArray(list) ||
    !list.every(
      (l) => l !== null && typeof l === "object" && typeof l.name === "string",
    )
  )
    throw new Failure("gh label list did not print an array of named labels");
  return new Set(list.map((l) => l.name.toLowerCase()));
}

const out = (text) => process.stdout.write(printed(text));

function main(argv) {
  try {
    const repo = parseArgs(argv);
    const labels = readLabels(LABELS_FILE);
    if (!isFolder(repo)) throw new Failure(`--repo ${repo} is not a folder`);
    if (!ghReady(repo)) {
      out(authLine("labels"));
      return;
    }
    const present = listPresent(repo);
    const created = [];
    let existing = 0;
    for (const label of labels) {
      if (present.has(label.name.toLowerCase())) {
        existing++;
        continue;
      }
      const r = gh(
        [
          "label",
          "create",
          label.name,
          "--color",
          label.color,
          "--description",
          label.description,
        ],
        repo,
      );
      if (r.status !== 0)
        throw new Failure(
          `label ${label.name} not created (${oneLine(r.stderr)}); created this run: ${created.join(", ") || "none"}`,
        );
      created.push(label.name);
      out(`created label ${label.name}`);
    }
    out(`labels: ${created.length} created, ${existing} present`);
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(printed(`🔴 ${err.message}`));
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
