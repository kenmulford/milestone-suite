"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { support, API, BASE, POSIX, T, issue, labels } = require("./support.js");
const { parseEdges } = require("../../scripts/engine/brief.js");
const { runWorkflow } = require("../../../../tests/helpers/workflow.js");

const S = support();
const RUN = ["--run", BASE];
const comment = (login, body, at = "2026-01-03T00:00:00Z") => ({ user: login === null ? null : { login }, body, created_at: at });
const fail = (...match) => ({ match, stdout: "", stderr: "gh: boom", status: 1 });
// What gh prints for the state read of an issue of another repo.
const foreign = (slug, n, stdout, status = 0) => ({ match: ["api", `repos/${slug}/issues/${n}`], stdout, status });
const stateOf = (state) => JSON.stringify({ state });
const foreignCalls = (stub) => stub.calls().map((c) => c.argv).filter((a) => /^repos\/[^{]/.test(String(a[1])));
const ownerReads = (stub) => stub.calls().map((c) => c.argv).filter((a) => a[1] === API.slice(0, -1));

const world = ({ branch = true } = {}) => {
  const w = S.world();
  if (branch) w.git("branch", BASE, "origin/main");
  return w;
};
const brief = (w, o = {}, rest = RUN, opts) => S.brief(w, o, rest, opts);
const ok = (w, o, rest, opts) => S.parsed(brief(w, o, rest, opts).r);
const folderOf = (w, name = BASE) => path.join(S.runFolder(w, name));
const triage = (w, n = 6) => path.join(w.root, ".milestone-config", ".runtime", "driver", `triage-${n}`);
const read = (folder, name) => fs.readFileSync(path.join(folder, name), "utf8");
const names = (out) => out.files.map((f) => path.basename(f)).sort();
const dirListing = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : null);
const hashOf = (text) => crypto.createHash("sha256").update(text).digest("hex");

const FIVE = issue(5, { title: "Five", body: "Body text\r\nline", labels: labels("a", "b"), created_at: "2026-01-01T00:00:00Z" });
const SIX = issue(6, { body: "Depends on #5\n", user: { login: "stranger" } });
const BASIC = {
  issues: [FIVE, SIX],
  description: "the milestone",
  perms: { stranger: "read", outsider: "read", writer: "write", triager: "triage" },
};

test("run mode writes the three files and prints the line with every field", T, () => {
  const w = world();
  const comments = {
    5: [comment("ken", "c1\r\nline"), comment("outsider", "bad"), comment("weird", "no lookup"), comment("a b", "bad login"), comment(null, "ghost"), comment("writer", "w1", "2026-01-04T00:00:00Z")],
  };
  const out = ok(w, { ...BASIC, comments });
  assert.deepEqual(Object.keys(out), ["runFolder", "mode", "files", "issues", "folded", "edges", "waits", "changed", "restated", "outside", "omitted"]);
  assert.equal(out.runFolder, folderOf(w));
  assert.equal(out.mode, "run");
  assert.deepEqual(names(out), ["issue-5.md", "issue-6.md", "milestone.md", "range.diff"]);
  assert.ok(out.files.every((f) => path.isAbsolute(f) && path.dirname(f) === out.runFolder));
  assert.deepEqual(out.issues, [{ number: 5, labels: ["a", "b"] }, { number: 6, labels: [] }]);
  assert.deepEqual(out.folded, []);
  assert.deepEqual(out.edges, [{ issue: 6, dependsOn: [5] }]);
  assert.deepEqual(out.waits, []);
  assert.deepEqual(out.changed, []);
  assert.deepEqual(out.restated, []);
  assert.deepEqual(out.outside, [{ number: 6, login: "stranger" }]);
  assert.equal(out.omitted, 4);
  assert.equal(
    read(out.runFolder, "issue-5.md"),
    "# #5 Five\n\nLabels: a, b\n\n## Body\nBody text\r\nline\n\n## Comments\n\n### ken 2026-01-03T00:00:00Z\nc1\r\nline\n\n### writer 2026-01-04T00:00:00Z\nw1\n",
  );
  for (const name of ["issue-5.md", "issue-6.md"]) assert.ok(!/bad|ghost|no lookup/.test(read(out.runFolder, name)));
  assert.equal(read(out.runFolder, "milestone.md"), "the milestone");
  assert.equal(read(out.runFolder, "range.diff"), "");
});

test("issues.json lists the open issues of the latest call, so an issue that left the milestone drops out while its old file stays", T, () => {
  const w = world();
  const first = ok(w, BASIC);
  assert.deepEqual(JSON.parse(read(first.runFolder, "issues.json")), [5, 6]);
  assert.ok(!names(first).includes("issues.json"), "a record of the run is no file of the brief for an agent");
  const second = ok(w, { ...BASIC, issues: [FIVE] });
  assert.deepEqual(JSON.parse(read(second.runFolder, "issues.json")), [5]);
  assert.ok(fs.existsSync(path.join(second.runFolder, "issue-6.md")));
});

const listed = (folder) => JSON.parse(read(folder, "milestone-issues.json"));
const MIXED = [
  issue(9, { title: "Nine" }),
  issue(7, { state: "closed", state_reason: "not_planned", title: "Seven" }),
  issue(8, { state: "closed", state_reason: "completed", title: "A\nB C\rD" }),
  issue(10, { state: "closed", title: "Ten" }),
  issue(11, { state: "closed", state_reason: null, title: "Eleven" }),
  issue(12, { state: "closed", state_reason: 5, title: "Twelve" }),
  issue(13, { state: "closed", state_reason: { reason: "completed" }, title: "Thirteen" }),
  issue(14, { title: "Parent", labels: labels("MD-Epic") }),
  issue(15, { title: "A pull request", pull_request: { url: "x" } }),
  issue(16, { title: "Sixteen", state_reason: "reopened" }),
];

test("milestone-issues.json lists every issue of the list, open and closed, ascending, with a one-line title and a null state_reason unless GitHub gives a string", T, () => {
  const w = world();
  const { r, stub } = brief(w, { issues: MIXED });
  const out = S.parsed(r);
  assert.equal(
    read(out.runFolder, "milestone-issues.json"),
    `${JSON.stringify(
      [
        { number: 7, title: "Seven", state: "closed", state_reason: "not_planned" },
        { number: 8, title: "A B C D", state: "closed", state_reason: "completed" },
        { number: 9, title: "Nine", state: "open", state_reason: null },
        { number: 10, title: "Ten", state: "closed", state_reason: null },
        { number: 11, title: "Eleven", state: "closed", state_reason: null },
        { number: 12, title: "Twelve", state: "closed", state_reason: null },
        { number: 13, title: "Thirteen", state: "closed", state_reason: null },
        { number: 16, title: "Sixteen", state: "open", state_reason: "reopened" },
      ],
      null,
      2,
    )}\n`,
  );
  assert.ok(!names(out).includes("milestone-issues.json"), "a record of the run is no file of the brief for an agent");
  assert.deepEqual(out.issues.map((i) => i.number), [9, 16]);
  const closed = [7, 8, 10, 11, 12, 13];
  const named = stub.argv().filter((a) => a.some((part) => closed.some((n) => new RegExp(`issues/${n}(?:/|$)|number=${n}$`).test(String(part)))));
  assert.deepEqual(named, [], "no gh call names a closed issue");
});

test("a milestone whose list holds no issue writes an empty array, and one with only closed issues lists them", T, () => {
  const w = world();
  assert.equal(read(ok(w, { issues: [] }).runFolder, "milestone-issues.json"), "[]\n");
  const out = ok(w, { issues: [issue(5, { state: "closed", state_reason: "completed" })] });
  assert.deepEqual(listed(out.runFolder), [{ number: 5, title: "issue 5", state: "closed", state_reason: "completed" }]);
});

test("--milestone, --issue and --run issue/<n>-<slug> write milestone-issues.json in their run folder, and an issue run lists the one issue, closed or open", T, () => {
  const w = world({ branch: false });
  w.git("branch", "issue/5-five", "origin/main");
  const viaMilestone = ok(w, { issues: MIXED.slice(0, 3) }, ["--milestone", "6"]);
  assert.equal(viaMilestone.runFolder, triage(w));
  assert.deepEqual(listed(triage(w)).map((i) => i.number), [7, 8, 9]);
  const closedFive = issue(5, { state: "closed", state_reason: "not_planned", title: "Five" });
  const viaIssue = ok(w, { single: closedFive, issues: [] }, ["--issue", "5"]);
  assert.equal(viaIssue.runFolder, triage(w, 5));
  assert.deepEqual(listed(triage(w, 5)), [{ number: 5, title: "Five", state: "closed", state_reason: "not_planned" }]);
  const viaRun = ok(w, { single: FIVE }, ["--run", "issue/5-five"]);
  assert.equal(viaRun.runFolder, folderOf(w, "issue/5-five"));
  assert.deepEqual(listed(viaRun.runFolder), [{ number: 5, title: "Five", state: "open", state_reason: null }]);
});

test("a later brief overwrites milestone-issues.json with its own list, and a run folder of an earlier brief gains the file with no other file changing", T, () => {
  const w = world();
  const first = ok(w, { ...BASIC, issues: [FIVE, SIX, issue(7, { state: "closed", state_reason: "completed" })] });
  assert.deepEqual(listed(first.runFolder).map((i) => i.number), [5, 6, 7]);
  const second = ok(w, { ...BASIC, issues: [FIVE] });
  assert.deepEqual(listed(second.runFolder).map((i) => i.number), [5]);

  const before = Object.fromEntries(fs.readdirSync(second.runFolder).filter((n) => n !== "milestone-issues.json").map((n) => [n, read(second.runFolder, n)]));
  fs.rmSync(path.join(second.runFolder, "milestone-issues.json"));
  const third = ok(w, { ...BASIC, issues: [FIVE] });
  assert.deepEqual(listed(third.runFolder).map((i) => i.number), [5]);
  assert.deepEqual(Object.fromEntries(fs.readdirSync(third.runFolder).filter((n) => n !== "milestone-issues.json").map((n) => [n, read(third.runFolder, n)])), before);
});

test("a milestone-issues.json that is a link or not a regular file is one stop line naming it and writes no file", POSIX, () => {
  const w = world();
  const first = ok(w, { issues: [FIVE], description: "d" });
  const file = path.join(first.runFolder, "milestone-issues.json");
  const real = path.join(w.home, "real.json");
  fs.writeFileSync(real, "keep\n");
  const before = Object.fromEntries(fs.readdirSync(first.runFolder).map((n) => [n, n === "milestone-issues.json" ? null : read(first.runFolder, n)]));
  for (const make of [() => fs.symlinkSync(real, file), () => fs.mkdirSync(file)]) {
    fs.rmSync(file, { recursive: true, force: true });
    make();
    S.stopped(brief(w, { issues: [issue(5, { title: "Changed" })], description: "d2" }).r, /milestone-issues\.json/);
    assert.equal(fs.readFileSync(real, "utf8"), "keep\n");
    for (const [n, text] of Object.entries(before)) if (text !== null) assert.equal(read(first.runFolder, n), text);
    assert.deepEqual(fs.readdirSync(first.runFolder).filter((n) => n.endsWith(".tmp")), []);
  }
});

test("milestone-issues.json is written through the temporary-file rename, and a failed write leaves no .tmp file", T, () => {
  const w = world();
  const folder = folderOf(w);
  // The write opens <file>.<pid>.tmp with the flag wx, so a file already there fails it, and the in-process call has the pid of this test.
  S.writeFile(path.join(folder, `milestone-issues.json.${process.pid}.tmp`), "in the way\n");
  S.stopped(brief(w, { issues: [FIVE] }).r, /milestone-issues\.json.*cannot be written/);
  assert.deepEqual(fs.readdirSync(folder).filter((n) => n.endsWith(".tmp")), []);
  assert.ok(!fs.existsSync(path.join(folder, "milestone-issues.json")));
});

test("an account has write access only on admin or write, a failed lookup is no access, and a bad login is never looked up", T, () => {
  const w = world();
  const comments = { 5: [comment("writer", "w"), comment("triager", "t"), comment("admin1", "a"), comment("a b", "x"), comment("nolookup", "n")] };
  const { r, stub } = brief(w, { issues: [FIVE], comments, perms: { writer: "write", triager: "triage", admin1: "admin" } });
  const out = S.parsed(r);
  assert.equal(out.omitted, 3);
  const text = read(out.runFolder, "issue-5.md");
  assert.ok(text.includes("### writer") && text.includes("### admin1") && !text.includes("### triager"));
  assert.ok(!stub.argv().some((a) => a.join(" ").includes("a b")));
});

test("the editor of a body is its login for a User, login[bot] for a Bot and null for any other type", T, () => {
  const run = (editor) => {
    const w = world();
    const o = { issues: [issue(5, { user: { login: "stranger" } })], perms: { stranger: "read", app: "admin", "app[bot]": "write" }, edit: { 5: { lastEditedAt: "2026-01-05T00:00:00Z", editor } } };
    return ok(w, o).outside.length;
  };
  assert.equal(run({ __typename: "Bot", login: "app" }), 0);
  assert.equal(run({ __typename: "User", login: "app" }), 0);
  assert.equal(run({ __typename: "Mannequin", login: "app" }), 1);
  assert.equal(run(null), 1);
  const w = world();
  const bot = { issues: [issue(5, { user: { login: "stranger" } })], perms: { stranger: "read", app: "admin" }, edit: { 5: { lastEditedAt: "2026-01-05T00:00:00Z", editor: { __typename: "Bot", login: "app" } } } };
  assert.equal(ok(w, bot).outside.length, 1);
});

test("a title rename by an account without write access, or by a deleted account, makes the issue outside", T, () => {
  for (const actor of [{ login: "stranger" }, null]) {
    const w = world();
    const events = { 5: [{ event: "labeled", actor: { login: "ken" }, created_at: "2026-01-01T00:00:00Z" }, { event: "renamed", actor, created_at: "2026-01-06T00:00:00Z" }] };
    const out = ok(w, { issues: [FIVE], events, perms: { stranger: "read" } });
    assert.equal(out.outside.length, 1);
    assert.equal(out.outside[0].number, 5);
  }
});

test("a run twice with no change rewrites identical files and reports no changed body; a changed body is reported, a new issue is not", T, () => {
  const w = world();
  const tricky = issue(5, { body: "x\n## Comments\nnot a comment\n" });
  const first = ok(w, { issues: [tricky], description: "d" });
  const before = Object.fromEntries(fs.readdirSync(first.runFolder).map((n) => [n, read(first.runFolder, n)]));
  const second = ok(w, { issues: [tricky], description: "d" });
  assert.deepEqual(second.changed, []);
  assert.deepEqual(Object.fromEntries(fs.readdirSync(first.runFolder).map((n) => [n, read(first.runFolder, n)])), before);
  const third = ok(w, { issues: [issue(5, { body: "x\n## Comments\nnot a comment, edited\n" }), issue(7)], description: "d" });
  assert.deepEqual(third.changed, [5]);
  const bodies = JSON.parse(read(first.runFolder, "bodies.json"));
  assert.equal(bodies["5"], hashOf("x\n## Comments\nnot a comment, edited\n"));
  assert.ok(bodies["7"] !== undefined);
});

test("a folded issue keeps its file and its recorded hash; a folded outside issue whose file is gone gets the title only", T, () => {
  const w = world();
  const first = ok(w, { issues: [FIVE, SIX] });
  const kept = read(first.runFolder, "issue-5.md");
  const hash = JSON.parse(read(first.runFolder, "bodies.json"))["5"];
  S.plantLocal(w, BASE, ["built\n\nIssue: #5"], "origin/main");
  const edited = issue(5, { title: "Five", body: "an outside edit", user: { login: "stranger" }, labels: labels("a", "b") });
  const second = ok(w, { issues: [edited, SIX], perms: { stranger: "read" } });
  assert.deepEqual(second.folded, [5]);
  assert.deepEqual(second.changed, []);
  assert.ok(!names(second).includes("issue-5.md"));
  assert.equal(read(first.runFolder, "issue-5.md"), kept);
  assert.equal(JSON.parse(read(first.runFolder, "bodies.json"))["5"], hash);

  fs.rmSync(path.join(first.runFolder, "issue-5.md"));
  const gone = ok(w, { issues: [edited, SIX], perms: { stranger: "read" } });
  assert.equal(read(gone.runFolder, "issue-5.md"), "# #5 Five\n");
  assert.deepEqual(gone.outside, [{ number: 5, login: "stranger" }, { number: 6, login: "stranger" }]);

  fs.rmSync(path.join(first.runFolder, "issue-5.md"));
  const inside = ok(w, { issues: [FIVE, SIX] });
  assert.ok(read(inside.runFolder, "issue-5.md").includes("## Body\nBody text"));
});

// Issue 5 is briefed once, then folded: the state a second brief of the run finds.
function foldedFive() {
  const w = world();
  const first = ok(w, BASIC);
  S.plantLocal(w, BASE, ["built\n\nIssue: #5"], "origin/main");
  return { w, folder: first.runFolder, kept: read(first.runFolder, "issue-5.md"), hash: JSON.parse(read(first.runFolder, "bodies.json"))["5"] };
}
const editedBy = (editor, body = "a person's edit\n") => ({ 5: { body, lastEditedAt: "2026-01-05T00:00:00Z", editor } });
const user = (login) => ({ __typename: "User", login });

test("a writer's edit of a folded issue's body rewrites its file, records the new hash and lists the issue in restated", T, () => {
  const { w, folder, kept, hash } = foldedFive();
  const comments = { 5: [comment("writer", "after the edit", "2026-01-06T00:00:00Z"), comment("outsider", "never shown")] };
  const out = ok(w, { ...BASIC, comments, edit: editedBy(user("writer")) });
  assert.deepEqual(out.folded, [5]);
  assert.deepEqual(out.restated, [5]);
  assert.deepEqual(out.changed, []);
  assert.ok(names(out).includes("issue-5.md"));
  const text = read(folder, "issue-5.md");
  assert.notEqual(text, kept);
  assert.equal(text, "# #5 Five\n\nLabels: a, b\n\n## Body\na person's edit\n\n\n## Comments\n\n### writer 2026-01-06T00:00:00Z\nafter the edit\n");
  const recorded = JSON.parse(read(folder, "bodies.json"));
  assert.equal(recorded["5"], hashOf("a person's edit\n"));
  assert.notEqual(recorded["5"], hash);
  assert.deepEqual(JSON.parse(read(folder, "restated.json")), [5]);
  const again = ok(w, { ...BASIC, comments, edit: editedBy(user("writer")) });
  assert.deepEqual(again.restated, [5]);
  assert.equal(read(folder, "issue-5.md"), text);
  fs.rmSync(path.join(folder, "restated.json"));
  assert.deepEqual(ok(w, { ...BASIC, comments, edit: editedBy(user("writer")) }).restated, []);
});

test("a restated issue stays in restated, whatever later briefs read, until finish.js update --record removes restated.json", T, () => {
  const w = world();
  const issues = [issue(5), issue(7)];
  const perms = { writer: "write" };
  const editOf = (n, body) => ({ [n]: { body, lastEditedAt: "2026-01-05T00:00:00Z", editor: user("writer") } });
  const folder = ok(w, { issues }).runFolder;
  S.plantLocal(w, BASE, ["built\n\nIssue: #5\n", "built\n\nIssue: #7\n"], "origin/main");
  assert.deepEqual(ok(w, { issues, perms, edit: editOf(5, "five") }).restated, [5]);
  assert.deepEqual(ok(w, { issues, perms }).restated, [5]);
  assert.deepEqual(ok(w, { issues, perms, edit: editOf(7, "seven") }).restated, [5, 7]);
  assert.deepEqual(JSON.parse(read(folder, "restated.json")), [5, 7]);
});

test("a number of restated.json that is no longer an open folded issue is not listed, and a file that is not an array of numbers is read as empty", T, () => {
  const { w, folder } = foldedFive();
  fs.writeFileSync(path.join(folder, "restated.json"), "[5, 9]\n");
  assert.deepEqual(ok(w, BASIC).restated, [5]);
  for (const bad of ["{}", "[\"5\"]", "not json", "[5.5]"]) {
    fs.writeFileSync(path.join(folder, "restated.json"), `${bad}\n`);
    assert.deepEqual(ok(w, BASIC).restated, [], bad);
  }
});

test("a brief with no restated issue writes no restated.json", T, () => {
  const w = world();
  const out = ok(w, BASIC);
  assert.ok(!fs.existsSync(path.join(out.runFolder, "restated.json")));
  assert.ok(!fs.existsSync(path.join(foldedFive().folder, "restated.json")));
});

test("restated holds the numbers ascending, right after changed", T, () => {
  const w = world();
  const issues = [issue(7), issue(5), issue(6)];
  ok(w, { issues });
  S.plantLocal(w, BASE, ["built\n\nIssue: #7\n", "built\n\nIssue: #5\n"], "origin/main");
  const edit = { 7: { body: "seven", lastEditedAt: "2026-01-05T00:00:00Z", editor: user("writer") }, 5: { body: "five", lastEditedAt: "2026-01-05T00:00:00Z", editor: user("writer") } };
  const out = ok(w, { issues, edit, perms: { writer: "write" } });
  assert.deepEqual(out.restated, [5, 7]);
  const keys = Object.keys(out);
  assert.equal(keys[keys.indexOf("changed") + 1], "restated");
});

test("an edit by an account without write access, a deleted account or a failed permission read keeps the file and the hash of a folded issue", T, () => {
  for (const [name, editor] of [["no write access", user("stranger")], ["deleted account", null], ["failed permission read", user("unlisted")]]) {
    const { w, folder, kept, hash } = foldedFive();
    const out = ok(w, { ...BASIC, edit: editedBy(editor) });
    assert.deepEqual(out.restated, [], name);
    assert.ok(!names(out).includes("issue-5.md"), name);
    assert.equal(read(folder, "issue-5.md"), kept, name);
    assert.equal(JSON.parse(read(folder, "bodies.json"))["5"], hash, name);
  }
  const { w, folder, kept } = foldedFive();
  const out = ok(w, { ...BASIC, comments: { 5: [comment("writer", "seen it", "2026-01-06T00:00:00Z")] }, edit: editedBy(user("stranger")) });
  assert.deepEqual(out.outside.filter((o) => o.number === 5), []);
  assert.deepEqual(out.restated, []);
  assert.equal(read(folder, "issue-5.md"), kept);
});

test("a folded issue whose body hash is unchanged, with no recorded hash, whose comments alone changed or that is outside keeps its file and is not restated", T, () => {
  const { w, folder, kept } = foldedFive();
  assert.deepEqual(ok(w, BASIC).restated, []);
  assert.deepEqual(ok(w, { ...BASIC, comments: { 5: [comment("writer", "new note", "2026-01-06T00:00:00Z")] }, edit: { 5: { lastEditedAt: "2026-01-05T00:00:00Z", editor: user("writer") } } }).restated, []);
  assert.equal(read(folder, "issue-5.md"), kept);

  fs.writeFileSync(path.join(folder, "bodies.json"), "{}\n");
  assert.deepEqual(ok(w, { ...BASIC, edit: editedBy(user("writer")) }).restated, []);
  assert.equal(read(folder, "issue-5.md"), kept);
  assert.equal(JSON.parse(read(folder, "bodies.json"))["5"], undefined);

  const out = foldedFive();
  const events = { 5: [{ event: "renamed", actor: { login: "stranger" }, created_at: "2026-01-09T00:00:00Z" }] };
  const renamed = ok(out.w, { ...BASIC, events, edit: editedBy(user("writer")) });
  assert.deepEqual(renamed.outside, [{ number: 5, login: "stranger" }, { number: 6, login: "stranger" }]);
  assert.deepEqual(renamed.restated, []);
  assert.equal(read(out.folder, "issue-5.md"), out.kept);
  assert.equal(JSON.parse(read(out.folder, "bodies.json"))["5"], out.hash);
});

test("restated is empty for a brief with no open issue and an unfolded issue is never restated", T, () => {
  const w = world();
  assert.deepEqual(ok(w, { issues: [issue(5, { state: "closed" })] }).restated, []);
  ok(w, { issues: [FIVE] });
  const out = ok(w, { issues: [FIVE], edit: editedBy(user("writer")), perms: { writer: "write" } });
  assert.deepEqual(out.changed, [5]);
  assert.deepEqual(out.restated, []);
});

test("a rewritten file of a folded issue is written through the link check", POSIX, () => {
  const { w, folder, hash } = foldedFive();
  const real = path.join(w.home, "real.md");
  fs.writeFileSync(real, "keep\n");
  fs.rmSync(path.join(folder, "issue-5.md"));
  fs.symlinkSync(real, path.join(folder, "issue-5.md"));
  S.stopped(brief(w, { ...BASIC, edit: editedBy(user("writer")) }).r, /issue-5\.md/);
  assert.equal(fs.readFileSync(real, "utf8"), "keep\n");
  assert.equal(JSON.parse(read(folder, "bodies.json"))["5"], hash);
});

test("--milestone and --issue write into triage-<number>, no range.diff, read no run branch and fold nothing", T, () => {
  const w = world({ branch: false });
  const viaMilestone = ok(w, BASIC, ["--milestone", "6"]);
  assert.equal(viaMilestone.mode, "milestone");
  assert.equal(viaMilestone.runFolder, triage(w));
  assert.deepEqual(names(viaMilestone), ["issue-5.md", "issue-6.md", "milestone.md"]);
  const bytes = read(triage(w), "issue-6.md");
  assert.equal(viaMilestone.folded.length, 0);

  const viaTitle = ok(w, BASIC, ["--milestone", "Rewrite: Driver!"]);
  assert.equal(viaTitle.runFolder, triage(w));

  const viaIssue = ok(w, { ...BASIC, single: SIX }, ["--issue", "6"]);
  assert.equal(viaIssue.mode, "issue");
  assert.equal(viaIssue.runFolder, triage(w));
  assert.deepEqual(names(viaIssue), ["issue-6.md", "milestone.md"]);
  assert.equal(read(triage(w), "issue-6.md"), bytes);
  assert.equal(read(triage(w), "milestone.md"), "the milestone");
  assert.ok(!fs.existsSync(path.join(triage(w), "range.diff")), "neither mode writes range.diff");
  assert.ok(!S.exists(w, `refs/heads/${BASE}`));
});

test("--issue rewrites milestone.md to its own milestone's description, and to nothing when the issue has none", T, () => {
  const w = world({ branch: false });
  ok(w, BASIC, ["--milestone", "6"]);
  const other = { match: ["api", `${API}milestones/7`], stdout: JSON.stringify({ number: 7, title: "x", description: "other list" }), status: 0 };
  ok(w, { single: issue(6, { milestone: { number: 7 } }), override: [other], issues: [] }, ["--issue", "6"]);
  assert.equal(read(triage(w), "milestone.md"), "other list");
  ok(w, { single: issue(6, { milestone: null }), issues: [] }, ["--issue", "6"]);
  assert.equal(read(triage(w), "milestone.md"), "");
});

test("--run issue/<n>-<slug> briefs that one issue", T, () => {
  const w = S.world();
  w.git("branch", "issue/5-five", "origin/main");
  const out = ok(w, { single: FIVE }, ["--run", "issue/5-five"]);
  assert.equal(out.mode, "run");
  assert.equal(out.runFolder, folderOf(w, "issue/5-five"));
  assert.deepEqual(out.issues, [{ number: 5, labels: ["a", "b"] }]);
});

test("none of --run, --milestone and --issue, two of them, or a bad value is a usage error", T, () => {
  const w = world();
  for (const rest of [[], [...RUN, "--milestone", "6"], ["--issue", "5", "--milestone", "6"], ["--run", "main"], ["--run", "../x"], ["--issue", "x"], ["--issue", "0"], ["--milestone"], ["--run"], [...RUN, "extra"]]) {
    S.usage(S.exec(w, ["brief", "--repo", w.root, ...rest]), /./);
  }
});

test("a run branch that does not exist stops", T, () => {
  const w = world({ branch: false });
  S.stopped(brief(w, BASIC).r, /does not exist|run branch/);
  assert.equal(dirListing(folderOf(w)), null);
});

test("a milestone with no open issue writes milestone.md and an empty range.diff and prints empty lists", T, () => {
  const w = world();
  const out = ok(w, { issues: [issue(5, { state: "closed" })], description: "d" });
  assert.deepEqual(names(out), ["milestone.md", "range.diff"]);
  assert.deepEqual([out.issues, out.folded, out.edges, out.waits, out.changed, out.restated, out.outside, out.omitted], [[], [], [], [], [], [], [], 0]);
  assert.equal(read(out.runFolder, "range.diff"), "");
  assert.equal(read(out.runFolder, "milestone.md"), "d");
});

// A run branch that changes a gitlink, made without a real submodule.
function gitlinkWorld() {
  const w = world({ branch: false });
  w.git("switch", "-c", BASE);
  w.git("update-index", "--add", "--cacheinfo", `160000,${w.git("rev-parse", "HEAD").trim()},sub`);
  w.git("commit", "-m", "gitlink");
  w.git("switch", "main");
  return w;
}

for (const [key, value] of [["diff.submodule", "log"], ["diff.ignoreSubmodules", "all"]]) {
  test(`range.diff holds the header of a changed gitlink under ${key}=${value}`, T, () => {
    const w = gitlinkWorld();
    w.git("config", key, value);
    const diff = read(ok(w, { issues: [] }).runFolder, "range.diff");
    assert.match(diff, /^diff --git a\/sub b\/sub$/m);
  });
}

test("range.diff is origin's integration branch against the run branch, with headers no user setting changes", T, () => {
  const w = world({ branch: false });
  w.git("switch", "-c", BASE);
  fs.writeFileSync(w.file("é.txt"), "new\n");
  fs.writeFileSync(w.file("README.md"), "scratch two\n");
  w.git("add", "README.md", "é.txt");
  w.git("commit", "-m", "work");
  w.git("switch", "main");
  for (const [k, v] of [["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"], ["diff.renames", "copies"], ["core.quotePath", "true"], ["diff.external", "false"]]) w.git("config", k, v);
  const out = ok(w, { issues: [] });
  const diff = read(out.runFolder, "range.diff");
  assert.match(diff, /^diff --git a\/README\.md b\/README\.md$/m);
  assert.match(diff, /^diff --git a\/é\.txt b\/é\.txt$/m);
  assert.ok(!diff.includes(".milestone-config"));
});

test("title and labels never carry a line break, and CRLF in a body stays", T, () => {
  const w = world();
  const odd = issue(5, { title: "A\nB C\rD", labels: labels("x\ny", "z"), body: "l1\r\nl2\r\n" });
  const out = ok(w, { issues: [odd] });
  const text = read(out.runFolder, "issue-5.md");
  assert.equal(text.split("\n")[0], "# #5 A B C D");
  assert.ok(text.includes("\nLabels: x y, z\n"));
  assert.ok(text.includes("## Body\nl1\r\nl2\r\n\n"));
});

test("title, body, edges and hash come from the GraphQL read, and that read runs before the comments and the events", T, () => {
  const w = world();
  const rest = issue(5, { title: "REST title", body: "rest body\nDepends on #1\n" });
  const edit = (body, title = "GQL title") => ({ 5: { title, body } });
  const first = brief(w, { issues: [rest], edit: edit("gql body\nDepends on #2\n") });
  const out = S.parsed(first.r);
  const text = read(out.runFolder, "issue-5.md");
  assert.ok(text.startsWith("# #5 GQL title\n"));
  assert.ok(text.includes("## Body\ngql body\nDepends on #2\n"));
  assert.ok(!text.includes("REST") && !text.includes("rest body"));
  assert.deepEqual(out.edges, [{ issue: 5, dependsOn: [2] }]);
  assert.equal(JSON.parse(read(out.runFolder, "bodies.json"))["5"], hashOf("gql body\nDepends on #2\n"));
  const argv = first.stub.argv();
  const at = (pred) => argv.findIndex(pred);
  const graphql = at((a) => a[1] === "graphql");
  assert.ok(graphql >= 0);
  assert.ok(graphql < at((a) => String(a[1]).includes("issues/5/comments")));
  assert.ok(graphql < at((a) => String(a[1]).includes("issues/5/events")));
  const restOnly = ok(w, { issues: [issue(5, { title: "other", body: "other rest" })], edit: edit("gql body\nDepends on #2\n") });
  assert.deepEqual(restOnly.changed, []);
  assert.deepEqual(ok(w, { issues: [rest], edit: edit("gql body edited\n") }).changed, [5]);
});

test("a GraphQL read whose title or body is not a string is a failed read", T, () => {
  for (const bad of [{ title: 5, body: "b" }, { title: "t", body: null }, { title: "t", body: undefined }]) {
    const w = world();
    S.stopped(brief(w, { issues: [FIVE], edit: { 5: bad } }).r, /gh api graphql/);
    assert.equal(dirListing(folderOf(w)), null);
  }
});

test("a gh call the lists need fails: one stop line and no file written", T, () => {
  const failures = {
    "issue list": fail("api", `${API}issues?milestone=6&state=all&per_page=100`),
    "milestone": fail("api", `${API}milestones/6`),
    "comments of the second issue": fail("api", `${API}issues/6/comments?per_page=100`),
    "events": fail("api", `${API}issues/6/events?per_page=100`),
    "graphql": fail("api", "graphql"),
  };
  for (const [name, row] of Object.entries(failures)) {
    const w = world();
    S.stopped(brief(w, { ...BASIC, override: [row] }).r, /gh/);
    assert.equal(dirListing(folderOf(w)), null, name);
  }
  const w = world();
  S.stopped(brief(w, { ...BASIC, edit: { 6: null } }).r, /gh api graphql/);
  assert.equal(dirListing(folderOf(w)), null);
});

test("a file that is a link is not written through, and no other file changes", POSIX, () => {
  const w = world();
  const first = ok(w, { issues: [FIVE], description: "d" });
  const real = path.join(w.home, "real.md");
  fs.writeFileSync(real, "keep\n");
  fs.rmSync(path.join(first.runFolder, "milestone.md"));
  fs.symlinkSync(real, path.join(first.runFolder, "milestone.md"));
  const before = read(first.runFolder, "issue-5.md");
  S.stopped(brief(w, { issues: [issue(5, { title: "Changed" })], description: "d2" }).r, /milestone\.md/);
  assert.equal(fs.readFileSync(real, "utf8"), "keep\n");
  assert.equal(read(first.runFolder, "issue-5.md"), before);
});

test("Depends on edges: list marker, first other word, #12 is not #1, fences, CRLF, self, sorted and unique", T, () => {
  const e = (n, body) => parseEdges(n, body).numbers;
  assert.deepEqual(e(9, "Depends on #1, #12 and #3 - adds #77\n"), [1, 3, 12]);
  assert.deepEqual(e(9, "- Depends on #12\n"), [12]);
  assert.deepEqual(e(9, "  * Depends on #2\n1. Depends on #4\n"), [2, 4]);
  assert.deepEqual(e(9, "Depends on #9\n"), []);
  assert.deepEqual(e(9, "Depends on #3\r\nDepends on #3\r\n"), [3]);
  assert.deepEqual(e(9, "```\nDepends on #3\n```\nDepends on #4\n"), [4]);
  assert.deepEqual(e(9, "~~~md\nDepends on #3\n~~~\n"), []);
  assert.deepEqual(e(9, "text Depends on #3\nDepends on the #3\nDepends on #x #4\n"), []);
  assert.deepEqual(e(9, "Depends on #1abc\n"), []);
  assert.deepEqual(e(9, null), []);
});

test("a cross-repo Depends on gives a waits entry holding the state the other repo reports", T, () => {
  for (const state of ["open", "closed"]) {
    const w = world();
    const run = brief(w, { issues: [issue(6, { body: "Depends on acme/api#12\n" })], override: [foreign("acme/api", 12, stateOf(state))] });
    assert.deepEqual(S.parsed(run.r).waits, [{ issue: 6, repo: "acme/api", number: 12, state }]);
    assert.deepEqual(foreignCalls(run.stub), [["api", "repos/acme/api/issues/12", "--jq", "{state: .state}"]]);
  }
});

test("edges holds no foreign number: a foreign-only issue has no entry and a mixed line keeps its same-repo numbers", T, () => {
  assert.deepEqual(parseEdges(9, "Depends on #5, acme/api#12 and #7\n"), { numbers: [5, 7], foreign: [{ repo: "acme/api", number: 12 }] });
  const w = world();
  const issues = [issue(5), issue(6, { body: "Depends on acme/api#12\n" }), issue(7), issue(8, { body: "Depends on #5, acme/api#12 and #7\n" })];
  const out = ok(w, { issues, override: [foreign("acme/api", 12, stateOf("open"))] });
  assert.deepEqual(out.edges, [{ issue: 8, dependsOn: [5, 7] }]);
  assert.deepEqual(out.waits, [{ issue: 6, repo: "acme/api", number: 12, state: "open" }, { issue: 8, repo: "acme/api", number: 12, state: "open" }]);
});

test("a state read that fails, is not JSON or holds another state gives unknown and brief still writes its files with no stop", T, () => {
  const read = "repos/acme/api/issues/12";
  const reads = {
    "exit 1": fail("api", read),
    "not JSON": foreign("acme/api", 12, "open\n"),
    "another state": foreign("acme/api", 12, stateOf("merged")),
    "upper case": foreign("acme/api", 12, stateOf("OPEN")),
    "no state": foreign("acme/api", 12, "{}"),
    "not an object": foreign("acme/api", 12, "null"),
    "no row": null,
  };
  for (const [name, row] of Object.entries(reads)) {
    const w = world();
    const out = ok(w, { issues: [issue(6, { body: "Depends on acme/api#12\n" })], override: row === null ? [] : [row] });
    assert.deepEqual(out.waits, [{ issue: 6, repo: "acme/api", number: 12, state: "unknown" }], name);
    assert.ok(!("stop" in out), name);
    assert.deepEqual(names(out), ["issue-6.md", "milestone.md", "range.diff"], name);
    assert.ok(fs.existsSync(path.join(out.runFolder, "bodies.json")), name);
  }
});

test("a brief with no cross-repo edge prints an empty waits and starts no gh read of another repo", T, () => {
  const w = world();
  const run = brief(w, BASIC);
  assert.deepEqual(S.parsed(run.r).waits, []);
  assert.deepEqual(foreignCalls(run.stub), []);
});

test("the printed line holds its keys in the documented order", T, () => {
  const w = world();
  const out = ok(w, { issues: [issue(6, { body: "Depends on acme/api#12\n" })], override: [foreign("acme/api", 12, stateOf("open"))] });
  assert.deepEqual(Object.keys(out), ["runFolder", "mode", "files", "issues", "folded", "edges", "waits", "changed", "restated", "outside", "omitted"]);
});

test("waits is ordered by issue, repo by < and number, and a reference named several times is read once", T, () => {
  const w = world();
  const issues = [
    issue(9, { body: "Depends on acme/api#12, ACME/x#1, acme/api#3, acme/api#12\nDepends on acme/api#12\n" }),
    issue(7, { body: "- Depends on acme/api#12\n" }),
    issue(8),
  ];
  const override = [foreign("acme/api", 12, stateOf("open")), foreign("acme/api", 3, stateOf("closed")), foreign("ACME/x", 1, stateOf("open"))];
  const run = brief(w, { issues, override });
  assert.deepEqual(S.parsed(run.r).waits, [
    { issue: 7, repo: "acme/api", number: 12, state: "open" },
    { issue: 9, repo: "ACME/x", number: 1, state: "open" },
    { issue: 9, repo: "acme/api", number: 3, state: "closed" },
    { issue: 9, repo: "acme/api", number: 12, state: "open" },
  ]);
  const reads = foreignCalls(run.stub).map((a) => a[1]);
  assert.deepEqual([...reads].sort(), ["repos/ACME/x/issues/1", "repos/acme/api/issues/12", "repos/acme/api/issues/3"]);
  assert.equal(ownerReads(run.stub).length, 1);
});

test("a reference named by an outside issue or an issue an outsider edited is no state read and waits as unknown", T, () => {
  const cases = {
    "outside issue": { issue: issue(6, { user: { login: "stranger" }, body: "Depends on acme/api#12\n" }), edit: {} },
    "body edited by a reader": {
      issue: issue(6, { body: "Depends on acme/api#12\n" }),
      edit: { 6: { lastEditedAt: "2026-01-05T00:00:00Z", editor: { __typename: "User", login: "stranger" } } },
    },
    "body edited by a deleted account": {
      issue: issue(6, { body: "Depends on acme/api#12\n" }),
      edit: { 6: { lastEditedAt: "2026-01-05T00:00:00Z", editor: null } },
    },
  };
  for (const [name, c] of Object.entries(cases)) {
    const w = world();
    const run = brief(w, { issues: [c.issue], edit: c.edit, perms: { stranger: "read" }, override: [foreign("acme/api", 12, stateOf("open"))] });
    assert.deepEqual(S.parsed(run.r).waits, [{ issue: 6, repo: "acme/api", number: 12, state: "unknown" }], name);
    assert.deepEqual(foreignCalls(run.stub), [], name);
    assert.deepEqual(ownerReads(run.stub), [], name);
  }
});

test("a body a writer edited is read", T, () => {
  const w = world();
  const edit = { 6: { lastEditedAt: "2026-01-05T00:00:00Z", editor: { __typename: "User", login: "writer" } } };
  const run = brief(w, { issues: [issue(6, { body: "Depends on acme/api#12\n" })], edit, perms: { writer: "write" }, override: [foreign("acme/api", 12, stateOf("open"))] });
  assert.deepEqual(S.parsed(run.r).waits, [{ issue: 6, repo: "acme/api", number: 12, state: "open" }]);
});

test("a state read for a writer's issue is not shared with an outside issue that names the same reference", T, () => {
  const w = world();
  const issues = [issue(6, { body: "Depends on acme/api#12\n" }), issue(7, { user: { login: "stranger" }, body: "Depends on acme/api#12\n" })];
  const run = brief(w, { issues, perms: { stranger: "read" }, override: [foreign("acme/api", 12, stateOf("closed"))] });
  assert.deepEqual(S.parsed(run.r).waits, [
    { issue: 6, repo: "acme/api", number: 12, state: "closed" },
    { issue: 7, repo: "acme/api", number: 12, state: "unknown" },
  ]);
  assert.deepEqual(foreignCalls(run.stub), [["api", "repos/acme/api/issues/12", "--jq", "{state: .state}"]]);
});

test("a reference whose owner differs from the owner of the repo the run reads is no state read and waits as unknown, and an owner of another case is read", T, () => {
  const w = world();
  const body = "Depends on other/api#3, ACME/api#12, acme/api#13\n";
  const override = [foreign("ACME/api", 12, stateOf("open")), foreign("acme/api", 13, stateOf("closed")), foreign("other/api", 3, stateOf("open"))];
  const run = brief(w, { issues: [issue(6, { body })], override });
  assert.deepEqual(S.parsed(run.r).waits, [
    { issue: 6, repo: "ACME/api", number: 12, state: "open" },
    { issue: 6, repo: "acme/api", number: 13, state: "closed" },
    { issue: 6, repo: "other/api", number: 3, state: "unknown" },
  ]);
  assert.deepEqual(foreignCalls(run.stub).map((a) => a[1]).sort(), ["repos/ACME/api/issues/12", "repos/acme/api/issues/13"]);
  assert.deepEqual(ownerReads(run.stub), [["api", "repos/{owner}/{repo}", "--jq", "{owner: .owner.login, name: .name}"]]);
});

test("a failed or malformed owner read makes every cross-repo reference unknown with no state read and brief still writes its files", T, () => {
  const read = ["api", "repos/{owner}/{repo}"];
  const reads = {
    "exit 1": fail(...read),
    "not JSON": { match: read, stdout: "acme\n", status: 0 },
    "no owner": { match: read, stdout: "{}", status: 0 },
    "empty owner": { match: read, stdout: JSON.stringify({ owner: "", name: "app" }), status: 0 },
    "not a string": { match: read, stdout: JSON.stringify({ owner: 7, name: "app" }), status: 0 },
    "no name": { match: read, stdout: JSON.stringify({ owner: "acme" }), status: 0 },
    "empty name": { match: read, stdout: JSON.stringify({ owner: "acme", name: "" }), status: 0 },
    "name not a string": { match: read, stdout: JSON.stringify({ owner: "acme", name: 7 }), status: 0 },
    "name that is no repo name": { match: read, stdout: JSON.stringify({ owner: "acme", name: ".." }), status: 0 },
  };
  for (const [name, row] of Object.entries(reads)) {
    const w = world();
    const run = brief(w, { issues: [issue(6, { body: "Depends on acme/api#12, acme/web#4\n" }), issue(7, { body: "Depends on acme/api#12\n" })], override: [row, foreign("acme/api", 12, stateOf("open"))] });
    const out = S.parsed(run.r);
    assert.deepEqual(out.waits.map((x) => x.state), ["unknown", "unknown", "unknown"], name);
    assert.deepEqual(foreignCalls(run.stub), [], name);
    assert.equal(ownerReads(run.stub).length, 1, name);
    assert.deepEqual(names(out), ["issue-6.md", "issue-7.md", "milestone.md", "range.diff"], name);
  }
});

test("a foreign number equal to the issue's own number is kept and a same-repo reference to itself is dropped", T, () => {
  assert.deepEqual(parseEdges(12, "Depends on #12, acme/api#12\n"), { numbers: [], foreign: [{ repo: "acme/api", number: 12 }] });
  const w = world();
  const out = ok(w, { issues: [issue(12, { body: "Depends on #12, acme/api#12\n" })], override: [foreign("acme/api", 12, stateOf("closed"))] });
  assert.deepEqual(out.edges, []);
  assert.deepEqual(out.waits, [{ issue: 12, repo: "acme/api", number: 12, state: "closed" }]);
});

test("a reference with a bad owner, name or number is no edge, no waits entry and no gh call", T, () => {
  const bad = [
    "-acme/api#12",
    "acme/..#12",
    "acme/.#12",
    "acme/api#0",
    "acme/api#12abc",
    "acme/api#",
    "acme/#12",
    "/api#12",
    "acme/api/extra#12",
    "ac me/api#12",
  ];
  for (const ref of bad) {
    assert.deepEqual(parseEdges(9, `Depends on ${ref}\n`), { numbers: [], foreign: [] }, ref);
    assert.deepEqual(parseEdges(9, `Depends on #3, ${ref}, #4\n`), { numbers: [3], foreign: [] }, ref);
  }
  const w = world();
  const run = brief(w, { issues: [issue(6, { body: bad.map((ref) => `Depends on ${ref}`).join("\n") })] });
  const out = S.parsed(run.r);
  assert.deepEqual([out.edges, out.waits], [[], []]);
  assert.deepEqual(foreignCalls(run.stub), []);
});

test("a cross-repo reference in a fence, after other text on its line or after a word that is no reference is not read", T, () => {
  const none = { numbers: [], foreign: [] };
  assert.deepEqual(parseEdges(9, "```\nDepends on acme/api#12\n```\n"), none);
  assert.deepEqual(parseEdges(9, "~~~md\nDepends on acme/api#12\n~~~\n"), none);
  assert.deepEqual(parseEdges(9, "text Depends on acme/api#12\n"), none);
  assert.deepEqual(parseEdges(9, "Depends on the acme/api#12\n"), none);
  assert.deepEqual(parseEdges(9, "Depends on #x acme/api#12\n"), none);
  assert.deepEqual(parseEdges(9, "```\nDepends on acme/api#12\n```\nDepends on acme/api#13\r\n"), { numbers: [], foreign: [{ repo: "acme/api", number: 13 }] });
  const w = world();
  const run = brief(w, { issues: [issue(6, { body: "```\nDepends on acme/api#12\n```\nsee Depends on acme/api#13\nDepends on the acme/api#14\n" })] });
  assert.deepEqual(S.parsed(run.r).waits, []);
  assert.deepEqual(foreignCalls(run.stub), []);
});

test("a folded issue's cross-repo edges are listed in waits like its same-repo edges in edges", T, () => {
  const w = world();
  S.plantLocal(w, BASE, ["built\n\nIssue: #5"], "origin/main");
  const five = issue(5, { body: "Depends on #4, acme/api#12\n" });
  const out = ok(w, { issues: [five, issue(6)], override: [foreign("acme/api", 12, stateOf("open")), foreign("acme/app", 4, stateOf("closed"))] });
  assert.deepEqual(out.folded, [5]);
  assert.deepEqual(out.edges, [{ issue: 5, dependsOn: [4] }]);
  assert.deepEqual(out.waits, [{ issue: 5, repo: "acme/api", number: 12, state: "open" }, { issue: 5, repo: "acme/app", number: 4, state: "closed" }]);
});

test("a short Depends on that names an issue outside the milestone waits with the home repo and the live state, and edges still lists it", T, () => {
  for (const state of ["open", "closed"]) {
    const w = world();
    const run = brief(w, { issues: [issue(6, { body: "Depends on #9\n" })], override: [foreign("acme/app", 9, stateOf(state))] });
    const out = S.parsed(run.r);
    assert.deepEqual(out.edges, [{ issue: 6, dependsOn: [9] }], state);
    assert.deepEqual(out.waits, [{ issue: 6, repo: "acme/app", number: 9, state }], state);
    assert.deepEqual(foreignCalls(run.stub), [["api", "repos/acme/app/issues/9", "--jq", "{state: .state}"]], state);
  }
});

test("--issue on a body naming an outside issue returns the same waits entry", T, () => {
  const w = world();
  const out = ok(w, { single: issue(6, { body: "Depends on #9\n" }), issues: [], override: [foreign("acme/app", 9, stateOf("open"))] }, ["--issue", "6"]);
  assert.deepEqual(out.edges, [{ issue: 6, dependsOn: [9] }]);
  assert.deepEqual(out.waits, [{ issue: 6, repo: "acme/app", number: 9, state: "open" }]);
});

test("the home repo in the full form and in the short form is one waits entry and one read", T, () => {
  const w = world();
  const issues = [
    issue(6, { body: "Depends on acme/app#9\n" }),
    issue(7, { body: "Depends on acme/app#9, #9\nDepends on ACME/APP#9\n" }),
  ];
  const run = brief(w, { issues, override: [foreign("acme/app", 9, stateOf("open"))] });
  assert.deepEqual(S.parsed(run.r).waits, [
    { issue: 6, repo: "acme/app", number: 9, state: "open" },
    { issue: 7, repo: "acme/app", number: 9, state: "open" },
  ]);
  assert.equal(foreignCalls(run.stub).length, 1);
  assert.equal(ownerReads(run.stub).length, 1);
});

test("a short Depends on inside the milestone, open or closed, has no waits entry and starts no state read", T, () => {
  const w = world();
  const issues = [issue(4, { state: "closed" }), issue(5), issue(6, { body: "Depends on #5, #4\n" })];
  const run = brief(w, { issues });
  const out = S.parsed(run.r);
  assert.deepEqual(out.edges, [{ issue: 6, dependsOn: [4, 5] }]);
  assert.deepEqual(out.waits, []);
  assert.deepEqual(foreignCalls(run.stub), []);
  assert.deepEqual(ownerReads(run.stub), []);
});

test("a short Depends on that names an md-epic parent or a pull request of the milestone has no waits entry and starts no state read", T, () => {
  const w = world();
  const issues = [
    issue(10, { title: "Parent", labels: labels("md-epic") }),
    issue(12, { title: "A pull request", pull_request: { url: "x" } }),
    issue(11, { body: "Depends on #10, #12\n" }),
  ];
  const run = brief(w, { issues });
  const out = S.parsed(run.r);
  assert.deepEqual(out.edges, [{ issue: 11, dependsOn: [10, 12] }]);
  assert.deepEqual(out.waits, []);
  assert.deepEqual(foreignCalls(run.stub), []);
  assert.deepEqual(ownerReads(run.stub), []);
});

test("a short outside reference of an outside issue or an issue an outsider edited waits as unknown with no state read of the number", T, () => {
  const cases = {
    "outside issue": { issue: issue(6, { user: { login: "stranger" }, body: "Depends on #9\n" }), edit: {} },
    "body edited by a reader": {
      issue: issue(6, { body: "Depends on #9\n" }),
      edit: { 6: { lastEditedAt: "2026-01-05T00:00:00Z", editor: { __typename: "User", login: "stranger" } } },
    },
  };
  for (const [name, c] of Object.entries(cases)) {
    const w = world();
    const run = brief(w, { issues: [c.issue], edit: c.edit, perms: { stranger: "read" }, override: [foreign("acme/app", 9, stateOf("open"))] });
    assert.deepEqual(S.parsed(run.r).waits, [{ issue: 6, repo: "acme/app", number: 9, state: "unknown" }], name);
    assert.deepEqual(foreignCalls(run.stub), [], name);
  }
});

test("a short outside reference whose state read fails or prints another state waits as unknown", T, () => {
  const read = "repos/acme/app/issues/9";
  const reads = {
    "exit 1": fail("api", read),
    "not JSON": foreign("acme/app", 9, "open\n"),
    "another state": foreign("acme/app", 9, stateOf("merged")),
    "no state": foreign("acme/app", 9, "{}"),
  };
  for (const [name, row] of Object.entries(reads)) {
    const w = world();
    const out = ok(w, { issues: [issue(6, { body: "Depends on #9\n" })], override: [row] });
    assert.deepEqual(out.waits, [{ issue: 6, repo: "acme/app", number: 9, state: "unknown" }], name);
    assert.ok(!("stop" in out), name);
  }
});

test("a short outside reference waits as unknown for the repo {owner}/{repo} when the home repo cannot be read", T, () => {
  const read = ["api", "repos/{owner}/{repo}"];
  const reads = {
    "exit 1": fail(...read),
    "not JSON": { match: read, stdout: "acme\n", status: 0 },
    "no name": { match: read, stdout: JSON.stringify({ owner: "acme" }), status: 0 },
    "no owner": { match: read, stdout: JSON.stringify({ name: "app" }), status: 0 },
  };
  for (const [name, row] of Object.entries(reads)) {
    const w = world();
    const run = brief(w, { issues: [issue(6, { body: "Depends on #9\n" })], override: [row, foreign("acme/app", 9, stateOf("open"))] });
    const out = S.parsed(run.r);
    assert.deepEqual(out.waits, [{ issue: 6, repo: "{owner}/{repo}", number: 9, state: "unknown" }], name);
    assert.deepEqual(foreignCalls(run.stub), [], name);
    assert.equal(ownerReads(run.stub).length, 1, name);
  }
});

test("a number several issues name by the short form is read once, and the entries of an issue are ordered by repo and number", T, () => {
  const w = world();
  const issues = [issue(7, { body: "Depends on #9, acme/api#2, #3\n" }), issue(8, { body: "Depends on #9\n" })];
  const override = [foreign("acme/app", 9, stateOf("open")), foreign("acme/app", 3, stateOf("closed")), foreign("acme/api", 2, stateOf("open"))];
  const run = brief(w, { issues, override });
  assert.deepEqual(S.parsed(run.r).waits, [
    { issue: 7, repo: "acme/api", number: 2, state: "open" },
    { issue: 7, repo: "acme/app", number: 3, state: "closed" },
    { issue: 7, repo: "acme/app", number: 9, state: "open" },
    { issue: 8, repo: "acme/app", number: 9, state: "open" },
  ]);
  assert.deepEqual(foreignCalls(run.stub).map((a) => a[1]).sort(), ["repos/acme/api/issues/2", "repos/acme/app/issues/3", "repos/acme/app/issues/9"]);
  assert.equal(ownerReads(run.stub).length, 1);
});

test("edges group one entry per issue, ascending and without repeats, and pass the argument check of build.js", T, async () => {
  const w = world();
  const issues = [issue(5), issue(6), issue(7, { body: "Depends on #6, #5, #6\n" }), issue(8, { body: "Depends on #5\nDepends on #7\n" })];
  const out = ok(w, { issues });
  assert.deepEqual(out.edges, [{ issue: 7, dependsOn: [5, 6] }, { issue: 8, dependsOn: [5, 7] }]);
  const args = {
    repo: w.root.replace(/\\/g, "/"),
    runBranch: BASE,
    runFolder: out.runFolder.replace(/\\/g, "/"),
    engine: path.join(w.root, "engine.js").replace(/\\/g, "/"),
    config: { parallel: false, domainSkills: [], nonNegotiables: [], projectPaths: [] },
    issues: out.issues.map((i) => ({ number: i.number, dependsOn: [], labels: i.labels })),
    open: out.issues.map((i) => i.number),
    folded: [],
    declaredEdges: out.edges,
  };
  const { result } = await runWorkflow(path.resolve(__dirname, "..", "..", "workflows", "build.js"), { args, agent: async () => null });
  assert.ok(!/declaredEdges/.test(String(result.error ?? "")), String(result.error));
});

test("a spawned process prints one line with its exit code", POSIX, () => {
  const w = world();
  const good = brief(w, BASIC, RUN, { spawn: true }).r;
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.stdout.split("\n").filter(Boolean).length, 1);
  assert.equal(S.exec(w, ["brief", "--repo", w.root], { spawn: true }).status, 2);
  const bad = brief(w, { ...BASIC, override: [fail("api", `${API}milestones/6`)] }, RUN, { spawn: true }).r;
  assert.equal(bad.status, 1);
});
