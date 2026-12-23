"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, BASE, POSIX, T } = require("./support.js");

const S = support();
const ISSUE_BRANCH = "issue/5-add-export";
const PLAIN = { light: false, until: "merge", keepOpen: false, reason: null };

const fileOf = (w, branch = BASE) => path.join(S.runFolder(w, branch), "options.json");
const call = (w, rest) => S.exec(w, ["options", "--repo", w.root, ...rest]);
const record = (w, rest, branch = BASE) => S.parsed(call(w, ["--run", branch, ...rest]));
const saved = (w, branch = BASE) => JSON.parse(fs.readFileSync(fileOf(w, branch), "utf8"));
function reasonFile(w, text = "a person asked for it\n") {
  const file = path.join(w.home, "reason.txt");
  fs.writeFileSync(file, text);
  return file;
}
// A world whose run folder holds an earlier options.json, so a refused call shows that it wrote nothing.
function earlier(text = "earlier\n") {
  const w = S.world();
  S.writeFile(fileOf(w), text);
  return w;
}
const kept = (w, text = "earlier\n") => assert.equal(fs.readFileSync(fileOf(w), "utf8"), text);

test("options.js and its tests require Node built-ins and the plugin's own scripts only", () => {
  for (const file of [path.join(__dirname, "..", "..", "scripts", "engine", "options.js"), __filename]) {
    for (const [, id] of fs.readFileSync(file, "utf8").matchAll(/require\("([^"]+)"\)/g)) assert.ok(id.startsWith("node:") || /^\.\.?\//.test(id), `${path.basename(file)}: ${id}`);
  }
});

test("every option writes options.json with the printed object as its content", T, () => {
  const w = S.world();
  const out = record(w, ["--until", "pr", "--keep-open", "--light", "--reason-file", reasonFile(w)]);
  assert.deepEqual(out, { light: true, until: "pr", keepOpen: true, reason: "a person asked for it" });
  assert.deepEqual(Object.keys(out), ["light", "until", "keepOpen", "reason"]);
  assert.deepEqual(saved(w), out);
  assert.deepEqual(Object.keys(saved(w)), ["light", "until", "keepOpen", "reason"]);
});

test("light and keepOpen are true only with their flag, and until is pr with --until pr and merge without it", T, () => {
  const w = S.world();
  const reason = ["--reason-file", reasonFile(w, "why")];
  const cases = [
    [["--light"], { light: true, until: "merge", keepOpen: false }],
    [["--keep-open"], { light: false, until: "merge", keepOpen: true }],
    [["--until", "pr"], { light: false, until: "pr", keepOpen: false }],
    [["--until=pr"], { light: false, until: "pr", keepOpen: false }],
  ];
  for (const [rest, want] of cases) assert.deepEqual(record(w, [...rest, ...reason]), { ...want, reason: "why" }, rest.join(" "));
});

test("the reason is the file's text folded to one line and cut to 200 characters", T, () => {
  const w = S.world();
  const folded = record(w, ["--light", "--reason-file", reasonFile(w, "\uFEFF\n  a small\r\nchange\tonly\u2028here \n\n")]);
  assert.equal(folded.reason, "a small change only here");
  const exact = "x".repeat(200);
  assert.equal(record(w, ["--light", "--reason-file", reasonFile(w, exact)]).reason, exact);
  assert.equal(record(w, ["--light", "--reason-file", reasonFile(w, "y".repeat(201))]).reason, "y".repeat(200));
  // Code points, so a character outside the basic plane is one and is never cut in half.
  assert.equal(record(w, ["--light", "--reason-file", reasonFile(w, "\u{1F600}".repeat(230))]).reason, "\u{1F600}".repeat(200));
});

test("a call with no option writes the default object over an earlier options.json, needs no reason file and reads none", T, () => {
  const w = earlier(JSON.stringify({ light: true, until: "pr", keepOpen: true, reason: "old" }));
  assert.deepEqual(record(w, []), PLAIN);
  assert.deepEqual(saved(w), PLAIN);
  // A reason file that would be refused if it were read: missing, a folder and empty.
  for (const file of [path.join(w.home, "absent.txt"), w.home, reasonFile(w, "")]) {
    assert.deepEqual(record(w, ["--reason-file", file]), PLAIN, file);
  }
});

const LIGHT = { light: true, until: "pr", keepOpen: false, reason: "a small change" };
const artifact = (w, name) => path.join(S.runFolder(w), name);

test("a start without --light after a light one removes finish.json and gates.json, and no other start does", T, () => {
  const w = S.world();
  const reason = ["--reason-file", reasonFile(w)];
  const names = ["finish.json", "gates.json"];
  const put = () => names.forEach((name) => S.writeFile(artifact(w, name), "{}\n"));
  const held = () => names.map((name) => fs.existsSync(artifact(w, name)));
  const after = (rest, want, label) => {
    put();
    record(w, rest);
    assert.deepEqual(held(), [want, want], label);
  };

  after([], true, "no earlier options.json");
  after(["--until", "pr", ...reason], true, "not light over not light");
  after(["--light", ...reason], true, "light over not light");
  after(["--light", ...reason], true, "light over light");
  put();
  S.usage(call(w, ["--run", BASE, "--bogus"]), /unknown flag/);
  assert.deepEqual(held(), [true, true], "a refused call");
  after(["--until", "pr", ...reason], false, "--until pr over light");
  after(["--light", ...reason], true, "light again");
  after([], false, "no option over light");
});

test("a light run's file that cannot be removed is a stop that keeps the light options.json", T, () => {
  const text = JSON.stringify(LIGHT);
  const w = earlier(text);
  fs.mkdirSync(artifact(w, "finish.json"));
  S.stopped(call(w, ["--run", BASE]), /finish\.json cannot be removed/);
  kept(w, text);
});

test("an option with no reason file, a missing one or one empty after folding is an error that writes nothing", T, () => {
  const w = earlier();
  const cases = [
    [["--light"], /--reason-file/],
    [["--keep-open"], /--reason-file/],
    [["--until", "pr"], /--reason-file/],
    [["--light", "--reason-file"], /--reason-file/],
    [["--light", "--reason-file="], /--reason-file/],
    [["--light", "--reason-file", path.join(w.home, "absent.txt")], /--reason-file does not exist/],
  ];
  for (const [rest, pattern] of cases) S.usage(call(w, ["--run", BASE, ...rest]), pattern);
  for (const text of ["", " \n\t\r\n", "\uFEFF\u2028"]) S.usage(call(w, ["--run", BASE, "--light", "--reason-file", reasonFile(w, text)]), /--reason-file holds no text/);
  kept(w);
});

test("a bad flag, value or --run is an error that writes nothing", T, () => {
  const w = earlier();
  const reason = ["--reason-file", reasonFile(w)];
  const cases = [
    [["--run", BASE, "--until"], /--until/],
    [["--run", BASE, "--until", "--light", ...reason], /--until/],
    [["--run", BASE, "--until", "merge", ...reason], /--until/],
    [["--run", BASE, "--until=", ...reason], /--until/],
    [["--run", BASE, "--bogus"], /unknown flag --bogus/],
    [["--run", BASE, "--light", "--light", ...reason], /--light given twice/],
    [["--run", BASE, "--keep-open", "--keep-open", ...reason], /--keep-open given twice/],
    [["--run", BASE, "--until", "pr", "--until", "pr", ...reason], /--until given twice/],
    [["--run", BASE, ...reason, ...reason], /--reason-file given twice/],
    [["--run", BASE, "--run", BASE], /--run given twice/],
    [["--run", BASE, "--light=yes", ...reason], /--light takes no value/],
    [["--run", BASE, "extra"], /unexpected argument extra/],
    [["--run", BASE, "--light", "extra", ...reason], /unexpected argument extra/],
    [[], /--run/],
    [["--run"], /--run needs a run branch/],
    [["--run", "main"], /--run needs a run branch/],
    [["--run", "milestone-6/x"], /--run needs a run branch/],
    [["--run", "milestone-6-../x"], /--run needs a run branch/],
  ];
  for (const [rest, pattern] of cases) S.usage(call(w, rest), pattern);
  kept(w);
});

test("a reason file that is not a regular file is a stop that writes nothing", T, () => {
  const w = earlier();
  S.stopped(call(w, ["--run", BASE, "--light", "--reason-file", w.home]), /--reason-file is not a regular file/);
  kept(w);
});

test("a reason file that is a link is a stop that writes nothing", POSIX, () => {
  const w = earlier();
  const link = path.join(w.home, "link.txt");
  fs.symlinkSync(reasonFile(w), link);
  S.stopped(call(w, ["--run", BASE, "--light", "--reason-file", link]), /--reason-file is not a regular file/);
  kept(w);
});

test("a run folder that ensureRunFolder refuses is a stop that writes nothing", T, () => {
  const w = S.world();
  S.writeFile(S.runFolder(w), "not a folder\n");
  S.stopped(call(w, ["--run", BASE]), /is not a plain folder/);
  assert.equal(fs.readFileSync(S.runFolder(w), "utf8"), "not a folder\n");

  const tracked = S.world();
  S.writeFile(tracked.file(".milestone-config/.runtime/driver/kept.txt"), "tracked\n");
  tracked.git("add", "-f", ".milestone-config/.runtime/driver/kept.txt");
  S.stopped(call(tracked, ["--run", BASE]), /tracked/);
  assert.ok(!fs.existsSync(fileOf(tracked)));
});

test("a run folder that is a link is a stop that writes nothing through it", POSIX, () => {
  const w = S.world();
  const away = S.temp("options-away-");
  fs.mkdirSync(path.dirname(S.runFolder(w)), { recursive: true });
  fs.symlinkSync(away, S.runFolder(w));
  S.stopped(call(w, ["--run", BASE]), /must not be a link/);
  assert.deepEqual(fs.readdirSync(away), []);
});

test("a failed write is a stop that leaves no options.json and no temporary file", T, () => {
  const w = S.world();
  fs.mkdirSync(fileOf(w), { recursive: true });
  S.stopped(call(w, ["--run", BASE]), /options\.json cannot be written/);
  assert.deepEqual(fs.readdirSync(S.runFolder(w)), ["options.json"]);
  assert.ok(fs.statSync(fileOf(w)).isDirectory());
});

test("the call makes a missing run folder and needs no run branch", T, () => {
  const w = S.world();
  for (const branch of [BASE, ISSUE_BRANCH]) {
    assert.ok(!S.exists(w, `refs/heads/${branch}`));
    assert.ok(!fs.existsSync(S.runFolder(w, branch)));
    assert.deepEqual(record(w, [], branch), PLAIN);
    assert.deepEqual(saved(w, branch), PLAIN);
    assert.ok(!S.exists(w, `refs/heads/${branch}`));
  }
});
