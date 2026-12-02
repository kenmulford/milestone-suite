"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");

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

const readText = (file) => fs.readFileSync(file, "utf8");
const readJson = (file) => JSON.parse(stripBom(readText(file)));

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
  readText,
  readJson,
  writeAtomic,
};
