"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const USAGE = "usage: node provision-labels.js [--repo <dir>]";
const LABELS_FILE = path.join(__dirname, "..", "contracts", "labels.json");

class Failure extends Error {}

function oneLine(text) {
  return String(text).replace(/\s+/g, " ").trim();
}

function parseArgs(argv) {
  let repo = ".";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--repo")
      throw new Failure(`unknown argument ${argv[i]}; ${USAGE}`);
    const value = argv[++i];
    if (typeof value !== "string" || value === "")
      throw new Failure(`--repo needs a folder; ${USAGE}`);
    repo = value;
  }
  return repo;
}

// A consumer file may carry a BOM and CRLF, and JSON.parse rejects the BOM.
function readConsumerJson(file) {
  let text = fs.readFileSync(file, "utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return JSON.parse(text.replace(/\r\n/g, "\n"));
}

function readLabels(file) {
  let labels;
  try {
    labels = readConsumerJson(file);
  } catch (err) {
    throw new Failure(`${file} could not be read: ${oneLine(err.message)}`);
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

// ENOENT from the spawn is a missing gh; any other spawn error is a failure.
function gh(args, cwd) {
  const r = spawnSync("gh", args, { cwd, encoding: "utf8" });
  if (r.error) {
    if (r.error.code === "ENOENT") return { missing: true };
    throw new Failure(
      `gh ${args.slice(0, 2).join(" ")} could not start: ${oneLine(r.error.message)}`,
    );
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function ghReady(cwd) {
  const r = gh(["auth", "status"], cwd);
  if (!r.missing && r.status === 0) return true;
  process.stdout.write(
    "🔴 labels skipped: gh is missing or signed out; run gh auth login, then run this step again\n",
  );
  return false;
}

function listPresent(cwd) {
  const r = gh(["label", "list", "--json", "name", "--limit", "1000"], cwd);
  if (r.status !== 0)
    throw new Failure(`gh label list failed: ${oneLine(r.stderr)}`);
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

function main(argv) {
  try {
    const repo = parseArgs(argv);
    const labels = readLabels(LABELS_FILE);
    if (!fs.statSync(repo, { throwIfNoEntry: false })?.isDirectory())
      throw new Failure(`--repo ${repo} is not a folder`);
    if (!ghReady(repo)) return;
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
      process.stdout.write(`created label ${label.name}\n`);
    }
    process.stdout.write(
      `labels: ${created.length} created, ${existing} present\n`,
    );
  } catch (err) {
    if (!(err instanceof Failure)) throw err;
    process.stderr.write(`🔴 ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main, parseArgs, readConsumerJson, readLabels };

if (require.main === module) main(process.argv.slice(2));
