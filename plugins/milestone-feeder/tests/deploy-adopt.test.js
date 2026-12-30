"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { readText, sectionOf } = require("../../../tests/helpers/skill-lines.js");
const { check } = require("../scripts/check-issue-body.js");
const { labelDigest } = require("../scripts/adoption.js");
const { API, TITLE, sha, pages, write, isWrite, writesOf, scratchConsumer, factsRows, permissionRows } = require("./helpers/deploy-world.js");

const PLUGIN = path.join(__dirname, "..");
const SCRIPTS = path.join(PLUGIN, "scripts");
const SCRIPT = path.join(SCRIPTS, "deploy.js");
const temp = tempPool();
const newStub = stubPool();
const RED = "🔴";
const ORIGINAL = "Original text of this issue. The issue body replaces it.";
const BACKLINK = "<!-- trello: https://trello.com/c/abc123 -->";

const comment = (original) => `${ORIGINAL}\n\n${original}`;
const lines = (text) => text.split("\n").filter(Boolean);
const redLines = (text) => lines(text).filter((l) => l.startsWith(RED));

const body = (summary, depends = []) =>
  [
    "## Summary",
    summary,
    "## Acceptance criteria",
    "- [ ] It works.",
    "## Design (recorded, consistent)",
    "## Dependencies",
    ...depends.map((n) => `- Depends on ${n} - it reads the file`),
    "",
  ].join("\n");

// One issue of the described world.
const issue = (number, title, text, extra = {}) => ({ number, title, body: text, labels: [], comments: [], state: "open", author: "ken", ...extra });

const world = (issues, extra = {}) => ({ description: "", issues, creates: [], ...extra });

// One gh stub table for a world. The write rows come first, because the argv of the milestone read is a prefix of the argv of its PATCH.
function table(w) {
  const rows = [];
  for (const c of w.creates)
    rows.push({
      match: write("issues", "POST"),
      once: true,
      ...(Number.isInteger(c) ? { stdout: JSON.stringify({ number: c }) } : { status: 1, stderr: `${c.fail}\n` }),
    });
  for (const n of [...w.issues.map((i) => i.number), ...w.creates.filter(Number.isInteger)]) {
    for (const [at, method, failing] of [
      [`issues/${n}/comments`, "POST", w.commentFail],
      [`issues/${n}`, "PATCH", w.patchFail],
    ]) {
      if ((failing ?? []).includes(n)) rows.push({ match: write(at, method), status: 1, stderr: "HTTP 500: refused\n" });
      rows.push({ match: write(at, method), stdout: "{}" });
    }
  }
  rows.push({ match: write("milestones/7", "PATCH"), stdout: "{}" });
  rows.push({ match: ["label", "create"], stdout: "" });

  const listed = w.issues.filter((i) => !i.moved);
  rows.push({
    match: ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages([{ number: 7, title: TITLE, state: "open", description: w.description }]),
  });
  rows.push({
    match: ["api", `${API}issues?milestone=7&state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages(
      listed.map((i) => ({
        number: i.number,
        title: i.title,
        state: i.state,
        labels: i.labels.map((name) => ({ name })),
        user: { login: i.author },
        created_at: "2026-01-01T00:00:00Z",
      })),
    ),
  });
  rows.push({ match: ["api", `${API}milestones/7`], stdout: JSON.stringify({ number: 7, open_issues: listed.length, closed_issues: 0 }) });
  rows.push({ match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"], stdout: pages((w.repoLabels ?? []).map((name) => ({ name }))) });
  for (const i of listed)
    rows.push(
      ...factsRows(i, { comments: i.comments.map((c) => ({ created_at: "2026-01-02T00:00:00Z", body: c.body, user: { login: c.author ?? "ken" } })) }),
    );
  rows.push(...permissionRows({ ken: "write", stranger: "none" }));
  return rows;
}

// The world as the writes of a run left it, for the run that follows.
function after(w, stub) {
  const next = structuredClone(w);
  const made = next.creates.filter(Number.isInteger);
  for (const call of stub.calls().filter((c) => isWrite(c.argv))) {
    if (call.argv[0] === "label") {
      next.repoLabels = [...(next.repoLabels ?? []), call.argv[2]];
      continue;
    }
    const at = call.argv[1].slice(API.length);
    const payload = JSON.parse(call.stdin);
    if (at === "issues") next.issues.push(issue(made.shift(), payload.title, payload.body, { labels: payload.labels }));
    else if (at === "milestones/7") next.description = payload.description;
    else {
      const [, number, comments] = /^issues\/(\d+)(\/comments)?$/.exec(at);
      const held = next.issues.find((i) => i.number === Number(number));
      if (comments) held.comments.push({ body: payload.body });
      else Object.assign(held, payload);
    }
  }
  next.creates = [];
  return next;
}

const wrote = (stub) =>
  stub
    .calls()
    .filter((c) => isWrite(c.argv))
    .map((c) => (c.argv[0] === "label" ? `label ${c.argv[2]}` : `${c.argv[3]} ${c.argv[1].slice(API.length)}`));

const sentTo = (stub, at, method) =>
  stub
    .calls()
    .filter((c) => JSON.stringify(c.argv) === JSON.stringify(write(at, method)))
    .map((c) => JSON.parse(c.stdin));

// The adoption entry of a row that keeps the number of `original`, and of a new row.
const entry = (tag, action, original, extra = {}) => ({
  tag,
  number: original.number,
  action,
  of: null,
  title: original.title,
  add: [],
  remove: [],
  digests: { title: sha(original.title), body: sha(original.body), labels: labelDigest(original.labels) },
  questions: [],
  ...extra,
});
const fresh = (tag, of = null, extra = {}) => ({ tag, number: null, action: "new", of, title: null, add: [], remove: [], digests: null, questions: [], ...extra });

const adoptionOf = (entries) => ({ milestoneNumber: 7, outside: [], rows: entries, unheld: [] });

function scratch(rows, entries, { record, waves, name } = {}) {
  return scratchConsumer(rows, {
    temp,
    prefix: "adopt-",
    record,
    name,
    pretty: true,
    over: { milestoneNumber: 7, adoption: adoptionOf(entries), ...(waves === undefined ? {} : { waves }) },
  });
}

const recordOf = (repo) => JSON.parse(fs.readFileSync(repo.recordFile, "utf8"));
const run = (stub, repo, sub = "adopt") => stub.run(process.execPath, [SCRIPT, sub, repo.planPath], { cwd: repo.dir });

// No call changes an assignee, an issue's state or an existing comment, and none closes, deletes or reopens an issue.
function assertSafe(stub) {
  for (const call of stub.calls().filter((c) => isWrite(c.argv))) {
    const text = JSON.stringify(call.argv);
    assert.notEqual(call.argv[3], "DELETE", text);
    if (call.argv[0] === "label") continue;
    assert.ok(!call.argv[1].includes("issues/comments/"), text);
    const keys = Object.keys(JSON.parse(call.stdin));
    for (const key of ["assignee", "assignees", "state", "state_reason"]) assert.ok(!keys.includes(key), `${text} ${key}`);
  }
}

function passes(repo, text, depends) {
  const dir = temp("adopt-body-");
  fs.writeFileSync(path.join(dir, "body.md"), text);
  fs.writeFileSync(path.join(dir, "edges.txt"), depends.map((n) => `#${n}\n`).join(""));
  return check([path.join(dir, "body.md"), repo.dir, "--edges", path.join(dir, "edges.txt")]);
}

test("a synthetic milestone goes from read to write: nothing before adopt, each written body passes the check and each original is in one comment", { skip }, () => {
  const originals = [
    issue(11, "Add the export button", body("Export."), { labels: ["docs"] }),
    issue(12, "Import is broken somewhere", "Just text.\n", { labels: ["team", "Risk:Heavy"] }),
    issue(13, "Sync and share", "Two things at once.\n"),
    issue(14, "Old thing", "Done long ago.\n", { state: "closed" }),
    issue(15, "Planted words", "Planted text.\n", { author: "stranger" }),
  ];
  const before = world(originals, { description: "Our team's notes.", creates: [31, 32] });
  const repo = scratch([{ tag: "#A", title: "Unused", body: "x\n" }], [fresh("#A")]);
  const at = (file) => path.join(repo.dir, file);

  const reading = newStub(table(before));
  const read = reading.run(process.execPath, [SCRIPT, "read-milestone", at("milestone.json"), "--milestone", "7"], { cwd: repo.dir });
  assert.equal(read.status, 0, read.stdout + read.stderr);

  const candidate = (tag, sources) => ({ tag, title: `Row ${tag}`, surface: "logic", risk: "light", sketch: "S.", sources });
  fs.writeFileSync(
    at("rows.json"),
    JSON.stringify({
      milestones: [
        {
          candidates: [candidate("#A", [11]), candidate("#B", [12]), candidate("#C", [13]), candidate("#D", [13]), candidate("#E", [])],
          edges: ["#B depends_on #A - it reads the file", "#D depends_on #C - it reads the file"],
        },
      ],
    }),
  );
  const mapped = spawnSync(process.execPath, [path.join(SCRIPTS, "adoption.js"), at("milestone.json"), at("rows.json"), repo.dir], { encoding: "utf8" });
  assert.equal(mapped.status, 0, mapped.stdout);
  const entries = JSON.parse(mapped.stdout).rows;
  assert.deepEqual(
    entries.map((e) => [e.tag, e.number, e.action, e.of]),
    [["#A", 11, "keep", null], ["#B", 12, "rewrite", null], ["#C", 13, "split", null], ["#D", null, "new", 13], ["#E", null, "new", null]],
  );

  const hand = "\n## Hand checks\n\n- Open it on a phone after #A\n";
  const planned = [
    { tag: "#A", title: "Add the export button", body: body("Export.") + hand },
    { tag: "#B", title: "Fix the import", body: body("Import.", ["#A"]) + hand },
    { tag: "#C", title: "Sync the list", body: body("Sync.") },
    { tag: "#D", title: "Share the list", body: body("Share.", ["#C"]) + hand },
    { tag: "#E", title: "Log the sync", body: body("Log.") },
  ];
  fs.writeFileSync(
    at("input.json"),
    JSON.stringify({
      goal: "Adopt the milestone",
      milestoneTitle: TITLE,
      versionProvenance: "explicit",
      sourceBrief: "inline",
      milestoneNumber: 7,
      originalBrief: "Brief.\n",
      waves: "- Wave 1: #A, #C, #E\n- Wave 2: #B, #D\n",
      issues: planned.map((r) => ({ ...r, labels: ["risk:light"] })),
      grounding: "- Degradations: none\n",
      adoption: { milestoneNumber: 7, outside: [15], unheld: [], rows: entries.map((e) => ({ ...e, questions: [] })) },
    }),
  );
  const rendered = spawnSync(process.execPath, [path.join(SCRIPTS, "plan-file.js"), "render", at("input.json"), "--out", at(repo.planPath)], { encoding: "utf8" });
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.deepEqual(writesOf(reading), []);

  const stub = newStub(table(before));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\twritten\n#B\t12\twritten\n#C\t13\twritten\n#D\t31\tcreated\n#E\t32\tcreated\nclean\n");
  assert.deepEqual(wrote(stub), [
    "label risk:light",
    "POST issues",
    "POST issues",
    "PATCH issues/11",
    "POST issues/12/comments",
    "PATCH issues/12",
    "POST issues/13/comments",
    "PATCH issues/13",
    "PATCH issues/31",
    "PATCH milestones/7",
    "POST issues/12/comments",
    "POST issues/31/comments",
  ]);
  assertSafe(stub);

  assert.deepEqual(sentTo(stub, "issues", "POST").map((p) => [p.title, p.labels, p.milestone]), [
    ["Share the list", ["risk:light"], 7],
    ["Log the sync", ["risk:light"], 7],
  ]);
  assert.deepEqual(sentTo(stub, "issues/11", "PATCH"), [{ labels: ["docs", "risk:light"] }]);
  assert.deepEqual(sentTo(stub, "issues/12", "PATCH"), [
    { title: "Fix the import", body: body("Import.", ["#11"]), labels: ["team", "risk:light"] },
  ]);
  assert.deepEqual(sentTo(stub, "issues/13", "PATCH"), [{ title: "Sync the list", body: body("Sync."), labels: ["risk:light"] }]);
  assert.deepEqual(sentTo(stub, "issues/31", "PATCH"), [{ body: body("Share.", ["#13"]) }]);

  for (const [number, depends] of [[12, [11]], [13, []]]) {
    const [{ body: written }] = sentTo(stub, `issues/${number}`, "PATCH");
    const checked = passes(repo, written, depends);
    assert.equal(checked.status, 0, `#${number}: ${JSON.stringify(checked)}`);
  }
  const posted = stub.calls().filter((c) => isWrite(c.argv) && c.argv[1]?.endsWith("/comments")).map((c) => [c.argv[1], JSON.parse(c.stdin).body]);
  for (const original of [originals[1], originals[2]])
    assert.deepEqual(
      posted.filter(([, text]) => text === comment(original.body)).map(([to]) => to),
      [`${API}issues/${original.number}/comments`],
    );
  assert.deepEqual(sentTo(stub, "issues/12/comments", "POST")[1], { body: "## Hand checks\n\n- Open it on a phone after #11" });
  assert.equal(sentTo(stub, "issues/11/comments", "POST").length, 0);
  for (const n of [14, 15]) assert.ok(!wrote(stub).some((line) => line.includes(`issues/${n}`)), `issue #${n}`);

  assert.deepEqual(sentTo(stub, "milestones/7", "PATCH"), [
    { description: "Our team's notes.\n\n- Wave 1: #11, #13, #32\n- Wave 2: #12, #31\n" },
  ]);
  const record = recordOf(repo);
  assert.equal(record.milestone, 7);
  assert.equal(record.clean, true);
  assert.equal(record.adopted, true);
  assert.deepEqual(record.issues["#A"], { number: 11, body: body("Export."), title: "Add the export button" });
  assert.deepEqual(record.issues["#B"], { number: 12, body: body("Import.", ["#11"]), title: "Fix the import" });
  assert.deepEqual(record.issues["#D"], { number: 31, body: body("Share.", ["#13"]), title: "Share the list" });

  const done = after(before, stub);
  for (const sub of ["adopt", "reconcile"]) {
    const again = newStub(table(done));
    const second = run(again, repo, sub);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.deepEqual(writesOf(again), [], sub);
    for (const [tag, number] of [["#A", 11], ["#B", 12], ["#C", 13], ["#D", 31], ["#E", 32]])
      assert.ok(second.stdout.includes(`${tag}\t${number}\tmatched\n`), `${sub}: ${second.stdout}`);
  }
});

test("an edited, closed, outside or moved issue gets one red line and no write, its record entry holds a null body, and update writes nothing", { skip }, () => {
  const originals = [11, 12, 13, 14, 15, 16].map((n) => issue(n, `Original ${n}`, `Text ${n}.\n`));
  const live = [
    { ...originals[0], body: "Edited since.\n" },
    { ...originals[1], title: "Renamed since" },
    { ...originals[2], labels: ["needs design"] },
    { ...originals[3], state: "closed" },
    { ...originals[4], title: "Secret words", author: "stranger" },
    { ...originals[5], moved: true },
  ];
  const tags = ["#A", "#B", "#C", "#D", "#E", "#F"];
  const rows = tags.map((tag, i) => ({ tag, title: `Planned ${tag}`, body: body(`New ${tag}.`) }));
  const repo = scratch(rows, tags.map((tag, i) => entry(tag, "rewrite", originals[i])));
  const stub = newStub(table(world(live)));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(wrote(stub), ["PATCH milestones/7"]);
  const red = redLines(out.stdout);
  assert.equal(red.length, 6, out.stdout);
  red.forEach((line, i) => assert.ok(line.includes(`#${11 + i}`), line));
  assert.ok(!/Secret|Planned|Original/.test(red[4]), red[4]);
  assert.deepEqual(
    lines(out.stdout).slice(6),
    ["#A\t11\tkept", "#B\t12\tkept", "#C\t13\tkept", "#D\t14\tclosed", "#E\t15\tkept", "#F\t16\tkept", "clean"],
  );
  assert.deepEqual(
    recordOf(repo).issues,
    Object.fromEntries(tags.map((tag, i) => [tag, { number: 11 + i, body: null, title: `Planned ${tag}` }])),
  );

  const again = newStub(table(after(world(live), stub)));
  const second = run(again, repo, "reconcile");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), [], second.stdout);
});

test("a keep row with no label change gets no issue write, so a plan of them writes only the description, and an empty one becomes the wave block", { skip }, () => {
  const originals = [issue(11, "One", body("One."), { labels: ["ui", "team"] }), issue(12, "Two", body("Two."))];
  const rows = originals.map((i, at) => ({ tag: ["#A", "#B"][at], title: i.title, body: i.body }));
  const repo = scratch(rows, originals.map((i, at) => entry(["#A", "#B"][at], "keep", i)));
  const stub = newStub(table(world(originals)));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tmatched\nclean\n");
  assert.deepEqual(wrote(stub), ["PATCH milestones/7"]);
  assert.deepEqual(sentTo(stub, "milestones/7", "PATCH"), [{ description: "- Wave 1: #11, #12\n" }]);
});

test("a blank original body gets no original-body comment, and the description keeps its text and its back-link as the last line", { skip }, () => {
  const original = issue(11, "One", "  \n", { labels: ["ui", "team"] });
  const repo = scratch([{ tag: "#A", title: "One", body: body("One.") }], [entry("#A", "rewrite", original, { remove: ["ui"] })]);
  const stub = newStub(table(world([original], { description: `Notes.\r\n\r\n${BACKLINK}` })));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(wrote(stub), ["PATCH issues/11", "PATCH milestones/7"]);
  assert.deepEqual(sentTo(stub, "issues/11", "PATCH"), [{ title: "One", body: body("One."), labels: ["team"] }]);
  assert.deepEqual(sentTo(stub, "milestones/7", "PATCH"), [{ description: `Notes.\n\n- Wave 1: #11\n\n${BACKLINK}` }]);
});

test("a description with a Wave line of its own stops the run with one red line and exit 3 before any write", { skip }, () => {
  const original = issue(11, "One", "Old.\n");
  for (const rows of [
    [{ tag: "#A", title: "One", body: body("One.") }],
    [{ tag: "#A", title: "One", body: body("One.") }, { tag: "#B", title: "Two", body: body("Two.") }],
  ]) {
    const repo = scratch(rows, [entry("#A", "rewrite", original), ...rows.slice(1).map((r) => fresh(r.tag))]);
    const stub = newStub(table(world([original], { description: "Notes.\n- Wave 1: the old order", creates: [31] })));
    const out = run(stub, repo);
    assert.equal(out.status, 3, out.stdout + out.stderr);
    assert.equal(redLines(out.stdout).length, 1, out.stdout);
    assert.equal(lines(out.stdout).length, 1, out.stdout);
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.existsSync(repo.recordFile), false);
  }
});

test("an adoption milestone number that names no milestone prints one red line, exits 3 and creates none", { skip }, () => {
  const original = issue(11, "One", "Old.\n");
  const repo = scratchConsumer([{ tag: "#A", title: "One", body: "New.\n" }], {
    temp,
    over: { adoption: { ...adoptionOf([entry("#A", "rewrite", original)]), milestoneNumber: 9 } },
  });
  const stub = newStub(table(world([original])));
  const out = run(stub, repo);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.equal(lines(out.stdout).length, 1, out.stdout);
  assert.ok(out.stdout.startsWith(RED) && out.stdout.includes("9"), out.stdout);
  assert.deepEqual(writesOf(stub), []);
});

test("a plan adopt cannot take exits 2 before any gh call", { skip }, () => {
  const original = issue(11, "One", "Old.\n");
  const rows = [{ tag: "#A", title: "One", body: "New.\n" }];
  const entries = [entry("#A", "rewrite", original)];
  const plain = scratchConsumer(rows, { temp });
  const grouped = scratchConsumer([{ ...rows[0], repo: "o/a" }], {
    temp,
    over: { waves: "", home: "o/a", repos: [{ repo: "o/a", role: "app", waves: "- Wave 1: #A\n" }] },
  });
  const misnamed = scratch(rows, entries, { name: "notes.md" });
  const unpaired = scratch(rows, [entry("#B", "rewrite", original)]);
  const extra = scratch(rows, [...entries, fresh("#B")]);
  const stub = newStub(table(world([original])));
  for (const [repo, named] of [[plain, /adoption/], [grouped, /repo groups/], [misnamed, /plan-<slug>\.md/], [unpaired, /#A/], [extra, /#B/]]) {
    const out = run(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(lines(out.stderr).length, 1, out.stderr);
    assert.match(out.stderr, named);
  }
  assert.equal(stub.run(process.execPath, [SCRIPT, "adopt"], { cwd: plain.dir }).status, 2);
  assert.deepEqual(stub.calls(), []);

  const other = scratch(rows, entries, { record: { milestone: 8, clean: true, issues: {} } });
  const out = run(stub, other);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.match(out.stderr, /#8/);
  assert.deepEqual(writesOf(stub), []);
});

test("a failed comment or edit exits 4 with every earlier create and write in the record, and the rerun repeats no write and no comment", { skip }, () => {
  const originals = [issue(12, "Two", "Old two.\n"), issue(13, "Three", "Old three.\n")];
  const rows = [
    { tag: "#B", title: "Two", body: body("Two.") },
    { tag: "#C", title: "Three", body: body("Three.") },
    { tag: "#E", title: "Five", body: body("Five.") },
  ];
  const entries = [entry("#B", "rewrite", originals[0]), entry("#C", "rewrite", originals[1]), fresh("#E")];
  for (const [failure, expected] of [
    [{ commentFail: [13] }, ["POST issues/13/comments", "PATCH issues/13", "PATCH milestones/7"]],
    [{ patchFail: [13] }, ["PATCH issues/13", "PATCH milestones/7"]],
  ]) {
    const repo = scratch(rows, entries);
    const before = world(originals, { creates: [31] });
    const first = newStub(table({ ...before, ...failure }));
    const out = run(first, repo);
    assert.equal(out.status, 4, out.stdout + out.stderr);
    assert.match(out.stderr, /HTTP 500: refused/);
    if (failure.commentFail) assert.equal(sentTo(first, "issues/13", "PATCH").length, 0);
    const record = recordOf(repo);
    assert.equal(record.clean, false);
    assert.equal(record.adopted, undefined);
    assert.deepEqual(record.issues, {
      "#B": { number: 12, body: body("Two."), title: "Two" },
      "#C": { number: 13, body: null, title: "Three" },
      "#E": { number: 31, body: body("Five."), title: "Five" },
    });

    // The world holds the writes that succeeded, so the failed call is left out of it.
    const succeeded = { calls: () => first.calls().slice(0, -1) };
    const second = newStub(table(after(before, succeeded)));
    const resumed = run(second, repo);
    assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
    assert.deepEqual(wrote(second), expected);
    assert.equal(recordOf(repo).adopted, true);
  }
});

test("an issue that already holds the text the run writes is recorded with no write", { skip }, () => {
  const original = issue(11, "Old name", "Old.\n");
  const repo = scratch([{ tag: "#A", title: "New name", body: body("One.") }], [entry("#A", "rewrite", original, { add: ["ui"] })]);
  const held = issue(11, "New name", body("One."), { labels: ["ui"] });
  const stub = newStub(table(world([held], { description: "- Wave 1: #11\n" })));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\nclean\n");
  assert.deepEqual(writesOf(stub), []);
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 11, body: body("One."), title: "New name" });
});

test("parked and dependency-skipped rows get no write, and update writes each once after the question is answered", { skip }, () => {
  const originals = [11, 12, 13].map((n) => issue(n, `Title ${n}`, `Old ${n}.\n`));
  const held = [originals[0], originals[1], { ...originals[2], body: "Edited since.\n" }];
  const rows = [
    { tag: "#A", title: "Title 11", marker: "parked", body: "" },
    { tag: "#B", title: "Title 12", body: body("Two.", ["#A"]) },
    { tag: "#C", title: "Title 13", marker: "parked", body: "" },
    { tag: "#D", title: "Fourth", marker: "parked", body: "" },
  ];
  const entries = [
    entry("#A", "rewrite", originals[0], { questions: ["Which format?"] }),
    entry("#B", "split", originals[1]),
    entry("#C", "rewrite", originals[2]),
    fresh("#D"),
  ];
  const repo = scratch(rows, entries);
  const before = world(held);
  const stub = newStub(table(before));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(wrote(stub), ["PATCH milestones/7"]);
  assert.ok(redLines(out.stdout).some((l) => l.includes("#A") && l.includes("Which format?")), out.stdout);
  assert.deepEqual(lines(out.stdout).slice(-5), ["#A\t11\tparked", "#B\t12\tskipped", "#C\t13\tparked", "#D\t\tparked", "clean"]);
  assert.deepEqual(recordOf(repo).issues, {
    "#A": { number: 11, body: "Old 11.\n", title: "Title 11" },
    "#B": { number: 12, body: "Old 12.\n", title: "Title 12" },
    "#C": { number: 13, body: null, title: "Title 13" },
  });

  const answered = [
    { tag: "#A", title: "Title 11", body: body("One.") },
    rows[1],
    rows[2],
    { tag: "#D", title: "Fourth", body: body("Four.") },
  ];
  fs.writeFileSync(path.join(repo.dir, repo.planPath), fs.readFileSync(path.join(scratch(answered, entries).dir, repo.planPath)));
  const done = { ...after(before, stub), creates: [31] };
  const update = newStub(table(done));
  const first = run(update, repo, "reconcile");
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.deepEqual(wrote(update), [
    "POST issues",
    "POST issues/11/comments",
    "PATCH issues/11",
    "POST issues/12/comments",
    "PATCH issues/12",
  ]);
  assert.deepEqual(sentTo(update, "issues/11/comments", "POST"), [{ body: comment("Old 11.\n") }]);
  assert.deepEqual(sentTo(update, "issues/12", "PATCH"), [{ title: "Title 12", body: body("Two.", ["#11"]), labels: [] }]);
  assert.ok(first.stdout.includes("#A\t11\tpatched\n"), first.stdout);
  assert.equal(recordOf(repo).adopted, true);

  const again = newStub(table(after(done, update)));
  const second = run(again, repo, "reconcile");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), []);
});

test("a plan tag left in a text of a new row leaves the record not clean and exits 4", { skip }, () => {
  const repo = scratch(
    [{ tag: "#A", title: "First", body: "Plan.\n" }, { tag: "#B", title: "Second", body: "Two.\n" }],
    [fresh("#A"), fresh("#B")],
    { record: { milestone: 7, clean: false, issues: { "#A": { number: 11, body: "Plan.\n", title: "First" }, "#B": { number: 12, body: "Two.\n", title: "Second" } } } },
  );
  const stub = newStub(table(world([issue(11, "First", "Plan. See #B.\n"), issue(12, "Second", "Two.\n")])));
  const out = run(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /plan tag #B is left in issue #11, line 1/);
  assert.ok(!out.stdout.includes("clean"), out.stdout);
  assert.equal(recordOf(repo).clean, false);
  assert.equal(recordOf(repo).adopted, undefined);
});

test("the update skill and the README say reconcile refuses an unfinished adoption and name the adopt command", () => {
  const stops = sectionOf(readText(path.join(PLUGIN, "skills", "update", "SKILL.md")), "Stop rules");
  const rule = stops.split("\n").find((l) => l.includes("An exit 3 of `deploy.js reconcile`"));
  assert.ok(rule.includes("adoption") && rule.includes("/milestone-feeder:adopt"), rule);
  const readme = sectionOf(readText(path.join(PLUGIN, "README.md")), "update");
  assert.ok(readme.includes("unfinished adoption") && readme.includes("/milestone-feeder:adopt"), readme);
});

// Adopts `rows`, then puts `answered` in place of the plan and runs update on the world adopt left.
function answeredUpdate(originals, rows, entries, answered, answeredEntries, change = (w) => w) {
  const repo = scratch(rows, entries);
  const before = world(originals);
  const first = newStub(table(before));
  const out = run(first, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  fs.writeFileSync(path.join(repo.dir, repo.planPath), fs.readFileSync(path.join(scratch(answered, answeredEntries).dir, repo.planPath)));
  const done = change(after(before, first));
  const update = newStub(table(done));
  const second = run(update, repo, "reconcile");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  return { repo, done, update, out: second };
}

const parkedRow = (tag, title) => ({ tag, title, marker: "parked", body: "" });
const rerun = (repo, w) => {
  const stub = newStub(table(w));
  const out = run(stub, repo, "reconcile");
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return writesOf(stub);
};

test("a keep row dropped at adopt time gets its labels from update once, and a label a person removes later stays removed", { skip }, () => {
  const originals = [
    issue(11, "Title 11", "Old 11.\n"),
    issue(12, "Title 12", body("Two."), { labels: ["team"] }),
    issue(13, "Title 13", body("Three.")),
  ];
  const written = { tag: "#C", title: "Title 13", body: body("Three.") };
  const rows = [parkedRow("#A", "Title 11"), { tag: "#B", title: "Title 12", marker: "dropped - depends on parked #A", body: "" }, written];
  const answered = [{ tag: "#A", title: "Title 11", body: body("One.") }, { tag: "#B", title: "Title 12", body: body("Two.") }, written];
  const entries = (add) => [entry("#A", "rewrite", originals[0]), entry("#B", "keep", originals[1], { add }), entry("#C", "keep", originals[2], { add: ["ui"] })];
  const removed = (w, number, labels) => {
    w.issues.find((i) => i.number === number).labels = labels;
    return w;
  };
  const { repo, done, update } = answeredUpdate(originals, rows, entries([]), answered, entries(["ui", "risk:light"]), (w) => removed(w, 13, []));
  assert.deepEqual(sentTo(update, "issues/12", "PATCH"), [{ labels: ["team", "ui", "risk:light"] }]);
  assert.equal(sentTo(update, "issues/13", "PATCH").length, 0);

  const written12 = after(done, update);
  assert.deepEqual(rerun(repo, written12), []);
  assert.deepEqual(rerun(repo, removed(written12, 12, ["team"])), []);
});

test("an answered row whose adoption entry changes no label takes its labels from its heading", { skip }, () => {
  const originals = [
    issue(11, "Title 11", "Old 11.\n", { labels: ["team", "risk:light", "ui"] }),
    issue(12, "Title 12", "Old 12.\n", { labels: ["risk:heavy"] }),
  ];
  const rows = [parkedRow("#A", "Title 11"), parkedRow("#B", "Title 12")];
  const answered = [
    { tag: "#A", title: "Title 11", body: body("One."), labels: ["risk:heavy"] },
    { tag: "#B", title: "Title 12", body: body("Two."), labels: ["ui"] },
  ];
  const entries = [entry("#A", "rewrite", originals[0]), entry("#B", "rewrite", originals[1])];
  const { update } = answeredUpdate(originals, rows, entries, answered, entries);
  assert.deepEqual(sentTo(update, "issues/11", "PATCH")[0].labels, ["team", "risk:heavy"]);
  assert.deepEqual(sentTo(update, "issues/12", "PATCH")[0].labels, ["risk:heavy", "ui"]);
});

test("an answered row with no suite label on its heading keeps the labels of its issue", { skip }, () => {
  const originals = [
    issue(11, "Title 11", "Old 11.\n", { labels: ["team", "ui", "risk:heavy"] }),
    issue(12, "Title 12", body("Two."), { labels: ["ui"] }),
  ];
  const rows = [parkedRow("#A", "Title 11"), parkedRow("#B", "Title 12")];
  const answered = [
    { tag: "#A", title: "Title 11", body: body("One.") },
    { tag: "#B", title: "Title 12", body: body("Two.") },
  ];
  const entries = [entry("#A", "rewrite", originals[0]), entry("#B", "keep", originals[1])];
  const { update } = answeredUpdate(originals, rows, entries, answered, entries);
  assert.deepEqual(sentTo(update, "issues/11", "PATCH").map((p) => p.labels), [["team", "ui", "risk:heavy"]]);
  assert.deepEqual(sentTo(update, "issues/12", "PATCH"), []);
});

test("an adopt rerun writes an answered row with the labels of its heading, and keeps its mark until that write", { skip }, () => {
  const originals = [issue(11, "Title 11", body("One.")), issue(12, "Title 12", "Old 12.\n")];
  const written = { tag: "#B", title: "Title 12", body: body("Two.") };
  const rows = [parkedRow("#A", "Title 11"), written];
  const entries = [entry("#A", "keep", originals[0]), entry("#B", "rewrite", originals[1])];
  const repo = scratch(rows, entries);
  const before = world(originals);
  // The world holds the writes that succeeded, so the failed call is left out of it.
  const stopped = (w, failing) => {
    const stub = newStub(table({ ...w, patchFail: [failing] }));
    const out = run(stub, repo);
    assert.equal(out.status, 4, out.stdout + out.stderr);
    return after(w, { calls: () => stub.calls().slice(0, -1) });
  };
  const saved = stopped(before, 12);
  const marked = { number: 11, body: body("One."), title: "Title 11", due: true };
  assert.deepEqual(recordOf(repo).issues["#A"], marked);

  const answered = [{ tag: "#A", title: "Title 11", body: body("One."), labels: ["ui", "risk:light"] }, written];
  fs.writeFileSync(path.join(repo.dir, repo.planPath), fs.readFileSync(path.join(scratch(answered, entries).dir, repo.planPath)));
  const again = stopped(saved, 11);
  assert.deepEqual(recordOf(repo).issues["#A"], marked);

  const stub = newStub(table(again));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\twritten\n#B\t12\twritten\nclean\n");
  assert.deepEqual(wrote(stub), ["PATCH issues/11", "PATCH issues/12", "PATCH milestones/7"]);
  assert.deepEqual(sentTo(stub, "issues/11", "PATCH"), [{ labels: ["ui", "risk:light"] }]);
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 11, body: body("One."), title: "Title 11" });
  assert.deepEqual(rerun(repo, after(again, stub)), []);
});

test("an adopt rerun writes an answered rewrite or split row, and keeps one whose issue was edited since with a red line", { skip }, () => {
  const originals = [11, 12, 13, 14].map((n) => issue(n, `Title ${n}`, `Old ${n}.\n`));
  const written = { tag: "#C", title: "Title 13", body: body("Three.") };
  const rows = [parkedRow("#A", "Title 11"), { tag: "#B", title: "Title 12", body: body("Two.", ["#A"]) }, written, parkedRow("#D", "Title 14")];
  const entries = [
    entry("#A", "rewrite", originals[0]),
    entry("#B", "split", originals[1]),
    entry("#C", "rewrite", originals[2]),
    entry("#D", "rewrite", originals[3]),
  ];
  const repo = scratch(rows, entries);
  const before = world(originals);
  const first = newStub(table({ ...before, patchFail: [13] }));
  const stopped = run(first, repo);
  assert.equal(stopped.status, 4, stopped.stdout + stopped.stderr);

  const answered = [{ tag: "#A", title: "Title 11", body: body("One.") }, rows[1], written, { tag: "#D", title: "Title 14", body: body("Four.") }];
  fs.writeFileSync(path.join(repo.dir, repo.planPath), fs.readFileSync(path.join(scratch(answered, entries).dir, repo.planPath)));
  // The world holds the writes that succeeded, so the failed call is left out of it.
  const saved = after(before, { calls: () => first.calls().slice(0, -1) });
  saved.issues.find((i) => i.number === 14).body = "Edited since.\n";
  const stub = newStub(table(saved));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(lines(out.stdout).filter((l) => !l.startsWith(RED)), ["#A\t11\twritten", "#B\t12\twritten", "#C\t13\twritten", "#D\t14\tkept", "clean"]);
  assert.ok(redLines(out.stdout).some((l) => l.includes("#14") && l.includes("changed since")), out.stdout);
  assert.deepEqual(wrote(stub), [
    "POST issues/11/comments",
    "PATCH issues/11",
    "POST issues/12/comments",
    "PATCH issues/12",
    "PATCH issues/13",
    "PATCH milestones/7",
  ]);
  assert.deepEqual(sentTo(stub, "issues/11", "PATCH"), [{ title: "Title 11", body: body("One."), labels: [] }]);
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 11, body: body("One."), title: "Title 11" });
  assert.deepEqual(recordOf(repo).issues["#D"], { number: 14, body: null, title: "Title 14" });
  assert.deepEqual(rerun(repo, after(saved, stub)), []);
});

test("an original body too long for one comment leaves its issue unwritten with a red line, in adopt and in update", { skip }, () => {
  const room = 65536 - comment("").length;
  const originals = [issue(11, "Long", "x".repeat(room + 1)), issue(12, "Full", "y".repeat(room)), issue(13, "Waiting", "z".repeat(room + 1))];
  const rows = [
    { tag: "#A", title: "Long", body: body("One.") },
    { tag: "#B", title: "Full", body: body("Two.") },
    parkedRow("#C", "Waiting"),
  ];
  const entries = ["#A", "#B", "#C"].map((tag, at) => entry(tag, "rewrite", originals[at]));
  const repo = scratch(rows, entries);
  const before = world(originals);
  const stub = newStub(table(before));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(redLines(out.stdout).some((l) => l.includes("#11")), out.stdout);
  assert.ok(out.stdout.includes("#A\t11\tkept\n#B\t12\twritten\n"), out.stdout);
  assert.deepEqual(wrote(stub), ["POST issues/12/comments", "PATCH issues/12", "PATCH milestones/7"]);

  const answered = [rows[0], rows[1], { tag: "#C", title: "Waiting", body: body("Three.") }];
  fs.writeFileSync(path.join(repo.dir, repo.planPath), fs.readFileSync(path.join(scratch(answered, entries).dir, repo.planPath)));
  const update = newStub(table(after(before, stub)));
  const second = run(update, repo, "reconcile");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(update), [], second.stdout);
  assert.ok(second.stdout.includes("#C\t13\tkept\n"), second.stdout);
  assert.ok(redLines(second.stdout).some((l) => l.includes("#13")), second.stdout);
});

test("update reports no outside or unheld issue of an adoption as a stray", { skip }, () => {
  const originals = [issue(11, "One", body("One.")), issue(15, "Planted", "x\n", { author: "stranger" }), issue(16, "Asked", "y\n")];
  const repo = scratchConsumer([{ tag: "#A", title: "One", body: body("One.") }], {
    temp,
    over: { milestoneNumber: 7, adoption: { milestoneNumber: 7, outside: [15], rows: [entry("#A", "keep", originals[0])], unheld: [{ number: 16, question: "Which?" }] } },
  });
  const before = world(originals);
  const stub = newStub(table(before));
  const out = run(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const second = run(newStub(table(after(before, stub))), repo, "reconcile");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(redLines(second.stdout), []);
});
