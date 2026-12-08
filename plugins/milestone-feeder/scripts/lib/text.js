"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const BOM = String.fromCharCode(0xfeff);
const CONTROL = new RegExp(`[\\p{Cc}${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]+`, "gu");

const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);
const lf = (text) => text.replace(/\r\n/g, "\n");
// GitHub returns what the web editor wrote, so a BOM and CRLF are not a difference.
const foldBody = (text) => lf(stripBom(text));
// A body also loses its trailing newlines, because an editor adds or drops them.
const normBody = (text) => foldBody(text).replace(/\n+$/, "");
const oneLine = (text) => String(text).replace(CONTROL, " ").trim();
const foldPath = (text) => String(text).replace(/\\/g, "/");
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

// A card URL is written into a milestone description as the contract's comment line, so it cannot hold a space, a query or the comment's own closing.
const CARD_URL = /^https:\/\/trello\.com\/c\/[A-Za-z0-9]+(?:\/[A-Za-z0-9._~%-]*)?$/;

// GitHub's `<owner>/<name>` form. A reader of text, such as the plan file parser and the body checker, tests this alone, so a dot name reaches the command that uses it and is refused there with that command's own message; `isRepoName` is the test for a repo that enters an API path, a command line or a folder name, where `..` would climb out of it.
const REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;
const isRepoName = (repo) => typeof repo === "string" && REPO_NAME.test(repo) && ![".", ".."].includes(repo.split("/")[1]);

const readText = (file) => fs.readFileSync(file, "utf8");
const readJson = (file) => JSON.parse(stripBom(readText(file)));

// The contracts of the plugin are read once per run, on first use, so a missing file ends the run that needs it and never at load.
const contracts = new Map();
function contract(name) {
  if (!contracts.has(name)) contracts.set(name, readJson(path.join(__dirname, "..", "..", "contracts", name)));
  return contracts.get(name);
}

// Written to a temporary file and renamed, so a kill leaves the old file or the new one and never a partial. The temporary file is removed only when this call made it.
function writeAtomic(target, text) {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  let made = false;
  try {
    const fd = fs.openSync(tmp, "wx");
    made = true;
    try {
      fs.writeFileSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } catch {
    if (made) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // The rename already moved it.
      }
    }
    throw new Error(`cannot write ${foldPath(target)}`);
  }
}

module.exports = {
  BOM,
  CONTROL,
  stripBom,
  lf,
  foldBody,
  normBody,
  oneLine,
  foldPath,
  isObject,
  CARD_URL,
  REPO_NAME,
  isRepoName,
  readText,
  readJson,
  contract,
  writeAtomic,
};
