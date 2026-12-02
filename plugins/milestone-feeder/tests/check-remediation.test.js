"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTemp } = require("../../../tests/helpers/temp.js");

const SCRIPT = path.resolve(__dirname, "..", "scripts", "check-remediation.js");
const CASES = path.join(__dirname, "fixtures", "check-remediation");
const CHECKS = [
  "span-real-and-gone",
  "replacement-once",
  "no-correction-section",
  "no-section-dropped",
  "already-applied",
];

const fold = (s) => s.replace(/\\/g, "/");

// Lines split on LF with each CR removed and no empty line after a final LF.
function fileLines(file) {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map((l) => l.replace(/\r/g, ""));
}

const expand = (lines, dir) => lines.map((l) => `${l.split("{dir}").join(dir)}\n`).join("");

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

function runCase(dir) {
  const extra = fileLines(path.join(dir, "args"));
  return run([
    path.join(dir, "live.md"),
    path.join(dir, "corrected.md"),
    path.join(dir, "findings.json"),
    dir,
    ...extra,
  ]);
}

const names = fs
  .readdirSync(CASES, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

for (const name of names) {
  test(`fixture ${name}`, () => {
    const dir = path.join(CASES, name);
    const out = runCase(dir);
    assert.equal(out.status, Number(fileLines(path.join(dir, "expected.exit"))[0]), out.stdout + out.stderr);
    assert.equal(out.stdout, expand(fileLines(path.join(dir, "expected.out")), ""));
    assert.equal(fold(out.stderr), fold(expand(fileLines(path.join(dir, "expected.err")), dir)));
  });
}

test("each of the five checks has a passing fixture and one that names it", () => {
  for (const id of CHECKS) {
    const pass = names.find((n) => n.startsWith(`pass-${id}`));
    const fail = names.find((n) => n.startsWith(`fail-${id}`));
    assert.ok(pass !== undefined && fail !== undefined, id);
    assert.equal(fileLines(path.join(CASES, pass, "expected.exit"))[0], "0");
    assert.equal(fileLines(path.join(CASES, pass, "expected.out")).length, 0);
    assert.equal(fileLines(path.join(CASES, fail, "expected.exit"))[0], "1");
    assert.ok(fileLines(path.join(CASES, fail, "expected.out")).every((l) => l.startsWith(`fail ${id}: `)), id);
  }
});

test("a finding the corrected body no longer has exits 0 with no output", () => {
  const out = run([
    path.join(CASES, "pass-pre-existing", "live.md"),
    path.join(CASES, "pass-span-real-and-gone", "corrected.md"),
    path.join(CASES, "pass-span-real-and-gone", "findings.json"),
    CASES,
  ]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr, "");
});

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const BOM = String.fromCharCode(0xfeff);
const crlf = (text) => text.split(LF).join(CR + LF);

// The live body is read from GitHub with CRLF and a BOM, while a span or replacement the model writes has LF.
function runFolded({ live, corrected, span, replacement }) {
  const dir = makeTemp("check-remediation-fold-");
  try {
    const put = (name, text) => {
      fs.writeFileSync(path.join(dir, name), text);
      return path.join(dir, name);
    };
    return run([
      put("live.md", live),
      put("corrected.md", corrected),
      put("findings.json", JSON.stringify([{ status: "CORRECTED", superseded_span: span, replacement }])),
      dir,
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const SOURCE = fs.readFileSync(path.join(CASES, "pass-span-real-and-gone", "live.md"), "utf8");
const TARGET = fs.readFileSync(path.join(CASES, "pass-span-real-and-gone", "corrected.md"), "utf8");
const SPAN = `Records are sorted by name.${LF}${LF}## Dependencies`;
const REPLACEMENT = `Records are sorted by date.${LF}${LF}## Dependencies`;

test("a CRLF live body with a BOM holds an LF span, and the checks pass", () => {
  const out = runFolded({ live: BOM + crlf(SOURCE), corrected: TARGET, span: SPAN, replacement: REPLACEMENT });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
});

test("a CRLF span is gone from an LF corrected body, and span-real-and-gone passes", () => {
  const out = runFolded({
    live: SOURCE,
    corrected: TARGET,
    span: crlf(SPAN),
    replacement: crlf(REPLACEMENT),
  });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
});

test("a CRLF corrected body with a BOM holds an LF replacement exactly once", () => {
  const out = runFolded({ live: SOURCE, corrected: BOM + crlf(TARGET), span: SPAN, replacement: REPLACEMENT });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
});

test("a replacement that extends the span passes, and one that leaves the bare span outside itself fails", () => {
  const span = "Depends on #3";
  const replacement = "Depends on #3 and #4";
  const live = `${SOURCE}${LF}Depends on #3${LF}`;
  const passed = runFolded({ live, corrected: `${SOURCE}${LF}${replacement}${LF}`, span, replacement });
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.equal(passed.stdout, "");
  const left = runFolded({ live, corrected: `${SOURCE}${LF}${replacement}${LF}${LF}${span}${LF}`, span, replacement });
  assert.equal(left.status, 1, left.stdout + left.stderr);
  assert.equal(left.stdout, `fail span-real-and-gone: ${span}\n`);
});

test("a shrink correction that was never applied fails, and the extend case still passes", () => {
  const span = "Depends on #3 and #4";
  const replacement = "Depends on #3";
  const live = `${SOURCE}${LF}${span}${LF}`;
  const unapplied = runFolded({ live, corrected: live, span, replacement });
  assert.equal(unapplied.status, 1, unapplied.stdout + unapplied.stderr);
  assert.equal(unapplied.stdout, `fail span-real-and-gone: ${span}\n`);
  const applied = runFolded({ live, corrected: `${SOURCE}${LF}${replacement}${LF}`, span, replacement });
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
});

test("a replacement placed inside the span's text passes, since removing it must not rebuild the span", () => {
  const span = "Depends on #3";
  const replacement = "[x]";
  const live = `${SOURCE}${LF}${span}${LF}`;
  const out = runFolded({ live, corrected: `${SOURCE}${LF}Depends on #${replacement}3${LF}`, span, replacement });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
});

test("no arguments exit 2 with one stderr line and no stdout", () => {
  const out = run([]);
  assert.equal(out.status, 2);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  assert.ok(out.stderr.startsWith("usage: check-remediation "), out.stderr);
});

test("a flag given twice or without a value exits 2", () => {
  const dir = path.join(CASES, "pass-span-real-and-gone");
  const base = [path.join(dir, "live.md"), path.join(dir, "corrected.md"), path.join(dir, "findings.json"), dir];
  for (const flags of [["--mode", "bug", "--mode", "bug"], ["--surface"], ["--surface", "ui", "--surface", "ui"]]) {
    const out = run([...base, ...flags]);
    assert.equal(out.status, 2, flags.join(" "));
    assert.equal(out.stdout, "");
    assert.equal(out.stderr.split("\n").filter(Boolean).length, 1, out.stderr);
  }
});

test("a check-issue-body run that exits 2 makes the run exit 2 with no stdout", () => {
  const dir = path.join(CASES, "pass-span-real-and-gone");
  const out = run([
    path.join(dir, "live.md"),
    path.join(dir, "corrected.md"),
    path.join(dir, "findings.json"),
    path.join(dir, "no-such-folder"),
  ]);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  const lines = out.stderr.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, out.stderr);
  assert.ok(lines[0].startsWith("check-remediation: check-issue-body.js "), lines[0]);
});

test("check-remediation.js requires only Node built-ins and files of the plugin", () => {
  const source = fs.readFileSync(SCRIPT, "utf8");
  const specifiers = [...source.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(specifiers.length > 0);
  for (const s of specifiers) assert.ok(s.startsWith("node:") || s.startsWith("."), s);
  assert.match(source, /require\("\.\/check-issue-body\.js"\)/);
});
