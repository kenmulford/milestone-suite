"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { parsePlan } = require("../scripts/plan-file.js");
const { rewriteTags, findTags } = require("../scripts/deploy.js");
const { renderManifest, normalize } = require("../scripts/roadmap.js");
const {
  API, TITLE, pages, write, isWrite, writesOf, bodyOf, callsTo, planText, scratchConsumer, factsRows, permissionRows, scoped,
} = require("./helpers/deploy-world.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const SOURCE = [
  SCRIPT,
  path.join(__dirname, "..", "scripts", "deploy-roadmap.js"),
  path.join(__dirname, "..", "scripts", "deploy-reconcile.js"),
  path.join(__dirname, "..", "scripts", "deploy-read-milestone.js"),
  path.join(__dirname, "..", "scripts", "deploy-adopt.js"),
  path.join(__dirname, "..", "scripts", "lib", "deploy-core.js"),
]
  .map((file) => fs.readFileSync(file, "utf8"))
  .join("\n");
const LABELS = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "contracts", "labels.json"), "utf8"),
);
const temp = tempPool();
const newStub = stubPool();
const BACKLINK = "<!-- trello: https://trello.com/c/abc123 -->";

const scratch = (rows, opts) => scratchConsumer(rows, { temp, ...opts });

const recordOf = (repo) =>
  JSON.parse(fs.readFileSync(path.join(repo.dir, ".milestone-feeder", "deploy-test.json"), "utf8"));
const hasRecord = (repo) => fs.existsSync(path.join(repo.dir, ".milestone-feeder", "deploy-test.json"));

// One gh stub table for a described world. Every read the script makes is a row, so an unexpected call fails with exit 99.
function table(w = {}) {
  const rows = [];
  const issues = w.issues ?? {};
  const all = Object.values(issues).flat();
  const created = (w.creates ?? []).filter(Number.isInteger);
  const perms = { ken: "write", stranger: "none", ...(w.perms ?? {}) };
  const milestonesArgv = ["api", `${API}milestones?state=all&per_page=100`];
  if (w.readFail) rows.push({ match: milestonesArgv, status: 1, stderr: "HTTP 502: bad gateway\n" });
  rows.push({ match: [...milestonesArgv, "--paginate", "--slurp"], stdout: pages(w.milestones ?? []) });
  for (const [m, list] of Object.entries(issues)) {
    rows.push({
      match: ["api", `${API}issues?milestone=${m}&state=all&per_page=100`, "--paginate", "--slurp"],
      stdout: pages(
        list.map((i) => ({
          number: i.number,
          title: i.title,
          state: i.state ?? "open",
          user: { login: i.author ?? "ken" },
          created_at: "2026-01-01T00:00:00Z",
          ...(i.pr ? { pull_request: {} } : {}),
        })),
      ),
    });
  }
  for (const i of all) {
    rows.push(
      ...factsRows(i, {
        graphqlFail: (w.graphqlFail ?? []).includes(i.number),
        comments: (i.comments ?? []).map((c) => ({ created_at: "2026-01-02T00:00:00Z", body: c.body, user: { login: c.author ?? "ken" } })),
        issueRow: true,
      }),
    );
    rows.push({ match: write(`issues/${i.number}/comments`, "POST"), stdout: "{}" });
  }
  rows.push(...permissionRows(perms));
  rows.push({
    match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"],
    stdout: pages((w.labels ?? []).map((name) => ({ name }))),
  });
  rows.push({ match: ["label", "create"], stdout: "" });
  const milestoneNumber = w.milestoneCreate ?? 7;
  if (w.milestoneFail) rows.push({ match: write("milestones", "POST"), status: 1, stderr: "HTTP 422: milestone refused\n" });
  rows.push({ match: write("milestones", "POST"), stdout: JSON.stringify({ number: milestoneNumber }) });
  for (const c of w.creates ?? [])
    rows.push({
      match: write("issues", "POST"),
      once: true,
      ...(Number.isInteger(c) ? { stdout: JSON.stringify({ number: c }) } : { status: 1, stderr: `${c.fail}\n` }),
    });
  for (const n of [...all.map((i) => i.number), ...created])
    rows.push({ match: write(`issues/${n}`, "PATCH"), stdout: "{}" });
  for (const m of [...(w.milestones ?? []).map((x) => x.number), milestoneNumber]) {
    if (w.descriptionFail) rows.push({ match: write(`milestones/${m}`, "PATCH"), status: 1, stderr: "HTTP 500: patch refused\n" });
    rows.push({ match: write(`milestones/${m}`, "PATCH"), stdout: "{}" });
  }
  // The milestone read the issue list is compared with. It follows the PATCH rows, because its argv is a prefix of theirs.
  for (const [m, list] of Object.entries(issues))
    rows.push({ match: ["api", `${API}milestones/${m}`], stdout: JSON.stringify({ number: Number(m), open_issues: list.length, closed_issues: 0 }) });
  return rows;
}

function deploy(stub, repo, args = [], opts = {}) {
  return stub.run(process.execPath, [SCRIPT, "deploy", opts.planPath ?? repo.planPath, ...args], { cwd: repo.dir });
}

function lines(text) {
  return text.split("\n").filter(Boolean);
}

const milestone = (number, description, extra = {}) => ({ number, title: TITLE, state: "open", description, ...extra });

const AB = [
  { tag: "#A", title: "First thing", body: "Needs #B and `#A`.\n" },
  { tag: "#B", title: "Second thing", labels: ["ui"], body: "After #A.\n" },
];

test("a plan with no milestone creates it and every issue, rewrites the tags and ends clean", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table({ labels: ["ui"], creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tcreated\n#B\t12\tcreated\nclean\n");
  const calls = stub.calls().filter((c) => isWrite(c.argv));
  assert.deepEqual(
    calls.map((c) => c.argv[1]),
    [`${API}milestones`, `${API}issues`, `${API}issues`, `${API}issues/11`, `${API}issues/12`, `${API}milestones/7`],
  );
  assert.deepEqual(bodyOf(calls[0]), { title: TITLE, description: "- Wave 1: #A, #B\n" });
  assert.deepEqual(bodyOf(calls[1]), { title: "First thing", body: "Needs #B and `#A`.\n", labels: [], milestone: 7 });
  assert.deepEqual(bodyOf(calls[2]), { title: "Second thing", body: "After #A.\n", labels: ["ui"], milestone: 7 });
  assert.deepEqual(bodyOf(calls[3]), { body: "Needs #12 and `#A`.\n" });
  assert.deepEqual(bodyOf(calls[4]), { body: "After #11.\n" });
  assert.deepEqual(bodyOf(calls[5]), { description: "- Wave 1: #11, #12\n" });
  assert.deepEqual(recordOf(repo), {
    milestone: 7,
    clean: true,
    issues: {
      "#A": { number: 11, body: "Needs #12 and `#A`.\n", title: "First thing" },
      "#B": { number: 12, body: "After #11.\n", title: "Second thing" },
    },
  });
});

test("a run that fails at the fourth create keeps three creates in the record and resumes without a duplicate", { skip }, () => {
  const tags = ["#A", "#B", "#C", "#D", "#E"];
  const rows = tags.map((tag, i) => ({ tag, title: `Row ${tag}`, body: `Next is ${tags[(i + 1) % 5]}.\n` }));
  const repo = scratch(rows);
  const first = newStub(table({ creates: [11, 12, 13, { fail: "HTTP 500: server exploded" }] }));
  const out = deploy(first, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#D/);
  assert.match(out.stderr, /HTTP 500: server exploded/);
  assert.equal(callsTo(first, "issues", "POST").length, 4);
  assert.deepEqual(recordOf(repo), {
    milestone: 7,
    clean: false,
    issues: Object.fromEntries(
      repo.plan.issues.slice(0, 3).map((r, i) => [r.tag, { number: 11 + i, body: r.body, title: r.title }]),
    ),
  });

  const known = repo.plan.issues.slice(0, 3).map((r, i) => ({ number: 11 + i, title: r.title, body: r.body }));
  const second = newStub(
    table({ milestones: [milestone(7, repo.plan.waves)], issues: { 7: known }, creates: [14, 15] }),
  );
  const resumed = deploy(second, repo);
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.deepEqual(
    callsTo(second, "issues", "POST").map((c) => bodyOf(c).title),
    ["Row #D", "Row #E"],
  );
  assert.equal(callsTo(second, "milestones", "POST").length, 0);
  const tag = /#[A-E](?![A-Za-z0-9_])/;
  const patched = writesOf(second).filter((a) => a[3] === "PATCH");
  assert.equal(patched.length, 6);
  for (const call of second.calls().filter((c) => c.argv[3] === "PATCH"))
    assert.ok(!tag.test(call.stdin), call.stdin);
  assert.equal(recordOf(repo).clean, true);
});

test("a second deploy over 45 existing issues makes zero writes", { skip }, () => {
  const tags = Array.from({ length: 45 }, (_, i) => `#T${i + 1}`);
  const rows = tags.map((tag, i) => ({
    tag,
    title: `Issue ${i + 1}`,
    body: i + 1 < 45 ? `See #T${i + 2}.\n` : "Last.\n",
  }));
  const targets = rows.map((r, i) => (i + 1 < 45 ? `See #${101 + i + 1}.\n` : "Last.\n"));
  const numbers = tags.map((_, i) => 101 + i);
  const description = `- Wave 1: ${numbers.map((n) => `#${n}`).join(", ")}\n`;
  const repo = scratch(rows, {
    record: {
      milestone: 7,
      clean: true,
      issues: Object.fromEntries(tags.map((tag, i) => [tag, { number: numbers[i], body: targets[i] }])),
    },
    over: { waves: `- Wave 1: ${tags.join(", ")}\n` },
  });
  const stub = newStub(
    table({
      milestones: [milestone(7, description)],
      issues: { 7: rows.map((r, i) => ({ number: numbers[i], title: r.title, body: targets[i] })) },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(lines(out.stdout).length, 46);
  assert.ok(lines(out.stdout).slice(0, 45).every((l) => l.endsWith("\tmatched")));
  assert.equal(lines(out.stdout)[45], "clean");
});

test("an adopted milestone that holds no issues gets one issue per plan row", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(
    table({ milestones: [milestone(5, "something else")], issues: { 5: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const out = deploy(stub, repo, ["--adopt-milestone", "5"]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tcreated\n#B\t12\tcreated\nclean\n");
  assert.equal(callsTo(stub, "milestones", "POST").length, 0);
  assert.deepEqual(
    callsTo(stub, "issues", "POST").map((c) => bodyOf(c).milestone),
    [5, 5],
  );
  assert.deepEqual(bodyOf(callsTo(stub, "milestones/5", "PATCH")[0]), { description: "- Wave 1: #11, #12\n" });
});

test("a closed match is printed as closed and is never recreated, reopened or edited", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: 7, clean: false, issues: {} } });
  const stub = newStub(
    table({
      milestones: [milestone(7, "x")],
      issues: { 7: [{ number: 21, title: "First thing", state: "closed", body: "Old closed body\n" }] },
      labels: ["ui"],
      creates: [22],
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t21\tclosed\n#B\t22\tcreated\nclean\n");
  assert.equal(callsTo(stub, "issues", "POST").length, 1);
  assert.equal(callsTo(stub, "issues/21", "PATCH").length, 0);
  assert.deepEqual(bodyOf(callsTo(stub, "issues/22", "PATCH")[0]), { body: "After #21.\n" });
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 21, body: null, title: "First thing" });
});

test("an issue with a planned title whose author has no write access is not matched", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: 7, clean: false, issues: {} } });
  const stub = newStub(
    table({
      milestones: [milestone(7, "x")],
      issues: { 7: [{ number: 31, title: "First thing", author: "stranger", body: "planted\n" }] },
      labels: ["ui"],
      creates: [32, 33],
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t32\tcreated\n#B\t33\tcreated\nclean\n");
  assert.equal(callsTo(stub, "issues/31", "PATCH").length, 0);
});

const N = new Map([
  ["#A", 11],
  ["#B", 12],
]);
const F = "```";
const REWRITE_ROWS = [
  ["see #A.", "see #11."],
  ["#A", "#11"],
  ["#A\n", "#11\n"],
  ["#A and #B", "#11 and #12"],
  ["(#A)", "(#11)"],
  ["#A-1", "#11-1"],
  ["#AB #A_ #A1 #Ax", "#AB #11_ #A1 #Ax"],
  ["hex #A1B2C3 and #A", "hex #A1B2C3 and #11"],
  ["not a tag #C", "not a tag #C"],
  [`a\n${F}\n#A\n${F}\n#A`, `a\n${F}\n#A\n${F}\n#11`],
  ["~~~\n#A\n~~~\n#A", "~~~\n#A\n~~~\n#11"],
  ["   ```\n#A\n   ```\n#A", "   ```\n#A\n   ```\n#11"],
  [`\`\`\`\`\n#A\n${F}\n#A\n\`\`\`\`\n#A`, `\`\`\`\`\n#A\n${F}\n#A\n\`\`\`\`\n#11`],
  [`${F}\n#A\nstill #A`, `${F}\n#A\nstill #A`],
  ["~~~\n#A\n```\n#A", "~~~\n#A\n```\n#A"],
  ["`#A` #A", "`#A` #11"],
  ["``a ` #A`` #A", "``a ` #A`` #11"],
  ["a ` #A", "a ` #11"],
  ["`a\n#A`", "`a\n#A`"],
  ["`a\n\n#A`", "`a\n\n#11`"],
];

test("rewriteTags rewrites a tag outside code and leaves hex codes, fences and code spans", () => {
  for (const [input, expected] of REWRITE_ROWS)
    assert.equal(rewriteTags(input, N), expected, JSON.stringify(input));
});

test("findTags names each plan tag left outside code with its line", () => {
  assert.deepEqual(findTags("x\n`#B`\n#A and #C\n", new Set(["#A", "#B"])), [{ tag: "#A", line: 3 }]);
});

test("the milestone description changes only above its final Trello back-link and keeps it on a second deploy", { skip }, () => {
  const repo = scratch(AB);
  const live = `legacy\nmore\n\n${BACKLINK}`;
  const first = newStub(
    table({ milestones: [milestone(5, live)], issues: { 5: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const out = deploy(first, repo, ["--adopt-milestone", "5"]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const patched = `- Wave 1: #11, #12\n\n${BACKLINK}`;
  assert.deepEqual(bodyOf(callsTo(first, "milestones/5", "PATCH")[0]), { description: patched });

  const second = newStub(
    table({
      milestones: [milestone(5, patched.replace(/\n/g, "\r\n"))],
      issues: {
        5: [
          { number: 11, title: "First thing", body: "Needs #12 and `#A`.\n" },
          { number: 12, title: "Second thing", body: "After #11.\n" },
        ],
      },
    }),
  );
  const again = deploy(second, repo);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(writesOf(second), []);
});

test("labels are created from labels.json when missing, never edited and a logic label is never applied", { skip }, () => {
  const rows = [
    { tag: "#A", title: "One", body: "a\n" },
    { tag: "#B", title: "Two", labels: ["ui", "risk:light"], body: "b\n" },
    { tag: "#C", title: "Three", labels: ["risk:heavy"], body: "c\n" },
  ];
  const repo = scratch(rows);
  const stub = newStub(table({ labels: ["UI"], creates: [11, 12, 13] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const entry = (name) => LABELS.find((l) => l.name === name);
  const argv = stub.argv();
  const created = argv.filter((a) => a[0] === "label");
  assert.deepEqual(created, [
    ["label", "create", "risk:light", "--color", entry("risk:light").color, "--description", entry("risk:light").description],
    ["label", "create", "risk:heavy", "--color", entry("risk:heavy").color, "--description", entry("risk:heavy").description],
  ]);
  stub.assertNoForce();
  assert.ok(
    argv.findIndex((a) => a[0] === "label") < argv.findIndex((a) => a[1] === `${API}issues` && isWrite(a)),
  );
  assert.deepEqual(
    callsTo(stub, "issues", "POST").map((c) => bodyOf(c).labels),
    [[], ["ui", "risk:light"], ["risk:heavy"]],
  );
  assert.ok(!argv.some((a) => a[1] === `${API}labels` && isWrite(a)));
});

test("a failed write prints gh's error and the name of the write, exits 4 and keeps what finished", { skip }, () => {
  const milestoneRepo = scratch(AB);
  const milestoneStub = newStub(table({ milestoneFail: true }));
  const milestoneOut = deploy(milestoneStub, milestoneRepo);
  assert.equal(milestoneOut.status, 4);
  assert.match(milestoneOut.stderr, /milestone create/);
  assert.match(milestoneOut.stderr, /HTTP 422: milestone refused/);
  assert.deepEqual(recordOf(milestoneRepo), { milestone: null, clean: false, issues: {} });

  const descRepo = scratch(AB);
  const descStub = newStub(table({ labels: ["ui"], creates: [11, 12], descriptionFail: true }));
  const descOut = deploy(descStub, descRepo);
  assert.equal(descOut.status, 4);
  assert.match(descOut.stderr, /description patch/);
  assert.match(descOut.stderr, /HTTP 500: patch refused/);
  assert.deepEqual(recordOf(descRepo).issues["#B"], { number: 12, body: "After #11.\n", title: "Second thing" });
  assert.equal(recordOf(descRepo).clean, false);
});

test("a failed read prints gh's error, exits 4 before any write and writes no record", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table({ readFail: true }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 4);
  assert.match(out.stderr, /HTTP 502: bad gateway/);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(hasRecord(repo), false);
});

test("a live body that matches neither the record nor the plan is kept; an equal body is matched; a record body is edited", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Alpha", body: "See #B.\n" },
    { tag: "#B", title: "Beta", body: "See #A.\n" },
    { tag: "#C", title: "Gamma", body: "Plain.\n" },
  ];
  const bom = String.fromCharCode(0xfeff);
  const repo = scratch(rows, {
    record: {
      milestone: 7,
      clean: false,
      issues: {
        "#A": { number: 41, body: "recorded A\n" },
        "#B": { number: 42, body: "See #A.\n" },
        "#C": { number: 43, body: "Old C\n" },
      },
    },
  });
  const stub = newStub(
    table({
      milestones: [milestone(7, "- Wave 1: #41, #42, #43\n")],
      issues: {
        7: [
          { number: 41, title: "Alpha", body: "hand edited text\n" },
          { number: 42, title: "Beta", body: `${bom}See #41.\n\n` },
          { number: 43, title: "Gamma", body: "Old C\r\n" },
        ],
      },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t41\tkept\n#B\t42\tmatched\n#C\t43\tmatched\nclean\n");
  assert.deepEqual(
    writesOf(stub).map((a) => a[1]),
    [`${API}issues/43`],
  );
  assert.deepEqual(recordOf(repo).issues, {
    "#A": { number: 41, body: "recorded A\n", title: "Alpha" },
    "#B": { number: 42, body: "See #41.\n", title: "Beta" },
    "#C": { number: 43, body: "Plain.\n", title: "Gamma" },
  });
});

test("a run that ends with a plan tag in a kept body names the tag and where it sits and exits 4", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Alpha", body: "See #B.\n" },
    { tag: "#B", title: "Beta", body: "Plain.\n" },
  ];
  const repo = scratch(rows, { record: { milestone: 7, clean: false, issues: {} } });
  const stub = newStub(
    table({
      milestones: [milestone(7, "- Wave 1: #41, #42\n")],
      issues: {
        7: [
          { number: 41, title: "Alpha", body: "hand edited, mentions #B\n" },
          { number: 42, title: "Beta", body: "Plain.\n" },
        ],
      },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#B.*issue #41.*line 1/);
  assert.ok(!lines(out.stdout).includes("clean"));
  assert.equal(recordOf(repo).clean, false);
});

test("a plan that plan-file.js parse rejects exits 2 before any gh call, printing what the parse printed", { skip }, () => {
  const repo = scratch(AB);
  fs.writeFileSync(path.join(repo.dir, repo.planPath), "not a plan\n");
  const stub = newStub(table());
  const out = deploy(stub, repo);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^plan-file: missing header line # Milestone plan:/);
  assert.deepEqual(stub.calls(), []);
  assert.equal(hasRecord(repo), false);
});

test("a missing driver.json exits 2 before any gh call", { skip }, () => {
  const repo = scratch(AB, { driver: false });
  const stub = newStub(table());
  const out = deploy(stub, repo);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /No \.milestone-config\/driver\.json/);
  assert.deepEqual(stub.calls(), []);
});

test("an exact-title milestone with no recorded or plan number needs the flag: one line per match, exit 3, no write", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table({ milestones: [milestone(5, "a"), milestone(6, "b", { state: "closed" })] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  const rows = lines(out.stdout);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /#5 \(open\)/);
  assert.match(rows[1], /#6 \(closed\)/);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(hasRecord(repo), false);
});

test("a record with a null milestone adopts the empty exact-title milestone whose description equals the plan's", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: null, clean: false, issues: {} } });
  const stub = newStub(
    table({ milestones: [milestone(5, repo.plan.waves)], issues: { 5: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(callsTo(stub, "milestones", "POST").length, 0);
  assert.deepEqual(
    callsTo(stub, "issues", "POST").map((c) => bodyOf(c).milestone),
    [5, 5],
  );
});

test("--adopt-milestone naming no milestone or another title exits 2 with one stderr line and no write", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table({ milestones: [milestone(5, "a"), { number: 8, title: "Other", state: "open", description: "" }] }));
  for (const number of ["99", "8"]) {
    const out = deploy(stub, repo, ["--adopt-milestone", number]);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(lines(out.stderr).length, 1, out.stderr);
  }
  assert.deepEqual(writesOf(stub), []);
});

test("a plan file not named plan-<slug>.md exits 2 with one stderr line and no gh call", { skip }, () => {
  const repo = scratch(AB, { name: "notes.md" });
  const stub = newStub(table());
  const out = deploy(stub, repo);
  assert.equal(out.status, 2);
  assert.equal(lines(out.stderr).length, 1, out.stderr);
  assert.deepEqual(stub.calls(), []);
});

test("a plan tag outside #[A-Za-z0-9]+ exits 2 with one stderr line naming it and no gh call", { skip }, () => {
  for (const tag of ["#A-1", "#A_1"]) {
    const repo = scratch([
      { tag: "#B", title: "Plain", body: "Plain.\n" },
      { tag, title: "Odd tag", body: "See #B.\n" },
    ]);
    const stub = newStub(table());
    const out = deploy(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(lines(out.stderr).length, 1, out.stderr);
    assert.ok(out.stderr.includes(tag), out.stderr);
    assert.deepEqual(stub.calls(), []);
    assert.equal(hasRecord(repo), false);
  }
});

test("no subcommand, an unknown one and a deploy with no plan file exit 2 with one stderr line and no gh call", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table());
  for (const args of [[], ["bogus"], ["deploy"], ["deploy", "a", "b"]]) {
    const out = stub.run(process.execPath, [SCRIPT, ...args], { cwd: repo.dir });
    assert.equal(out.status, 2, args.join(" "));
    assert.equal(lines(out.stderr).length, 1, out.stderr);
  }
  assert.deepEqual(stub.calls(), []);
});

test("deploy.js sets NoDefaultCurrentDirectoryInExePath before it starts gh", { skip }, () => {
  const repo = scratch(AB);
  const bin = temp("deploy-gh-");
  const seen = path.join(bin, "seen.txt");
  fs.writeFileSync(
    path.join(bin, "gh"),
    `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(seen)}, String(process.env.NoDefaultCurrentDirectoryInExePath));\nprocess.exitCode = 1;\n`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: [bin, process.env.PATH].join(path.delimiter) };
  delete env.NoDefaultCurrentDirectoryInExePath;
  const out = spawnSync(process.execPath, [SCRIPT, "deploy", repo.planPath], { cwd: repo.dir, env, encoding: "utf8" });
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(fs.readFileSync(seen, "utf8"), "1");
});

test("deploy.js requires only Node built-ins and files of the plugin", () => {
  const specifiers = [...SOURCE.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(specifiers.length > 0);
  for (const s of specifiers) assert.ok(s.startsWith("node:") || s.startsWith("."), s);
});

test("read-body writes the body unchanged, prints its sha256 and exits 0", { skip }, () => {
  const repo = scratch(AB);
  const body = "First line\r\nsecond é line\n\n";
  const stub = newStub(table({ issues: { 7: [{ number: 51, title: "T", body }] } }));
  const file = path.join(repo.dir, "live.md");
  const out = stub.run(process.execPath, [SCRIPT, "read-body", "51", file], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), body);
  assert.equal(out.stdout, `${crypto.createHash("sha256").update(Buffer.from(body, "utf8")).digest("hex")}\n`);
});

test("read-body exits 6 without a write for an outside issue and 4 on a failed gh read", { skip }, () => {
  const repo = scratch(AB);
  const file = path.join(repo.dir, "live.md");
  const outside = newStub(table({ issues: { 7: [{ number: 52, title: "T", author: "stranger", body: "x\n" }] } }));
  const refused = outside.run(process.execPath, [SCRIPT, "read-body", "52", file], { cwd: repo.dir });
  assert.equal(refused.status, 6, refused.stdout + refused.stderr);
  assert.equal(fs.existsSync(file), false);
  const failing = newStub(table({ issues: { 7: [{ number: 53, title: "T", body: "x\n" }] }, graphqlFail: [53] }));
  const failed = failing.run(process.execPath, [SCRIPT, "read-body", "53", file], { cwd: repo.dir });
  assert.equal(failed.status, 4, failed.stdout + failed.stderr);
  assert.equal(fs.existsSync(file), false);
});

test("read-body makes the folder of its output file", { skip }, () => {
  const repo = scratch(AB);
  const stub = newStub(table({ issues: { 7: [{ number: 51, title: "T", body: "Live\n" }] } }));
  const file = path.join(repo.dir, "not-made", "brief.md");
  const out = stub.run(process.execPath, [SCRIPT, "read-body", "51", file], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), "Live\n");
});

// ---- end-of-milestone fixes

const EXPORT_ROWS = [
  { tag: "#A", title: "Add export button", body: "Plain A.\n" },
  { tag: "#B", title: "Add audit log", body: "Plain B.\n" },
];
const EXPORT_RECORD = {
  milestone: 7,
  clean: false,
  issues: { "#A": { number: 10, body: "Plain A.\n" }, "#B": { number: 11, body: "Plain B.\n" } },
};
const EXPORT_ISSUES = [
  { number: 10, title: "Add export helper", body: "Helper.\n" },
  { number: 11, title: "Add export button", body: "Plain A.\n" },
];

test("a recorded tag match whose issue has another title falls through to the title match, in deploy", { skip }, () => {
  const repo = scratch(EXPORT_ROWS, { record: EXPORT_RECORD });
  const stub = newStub(table({ milestones: [milestone(7, "x")], issues: { 7: EXPORT_ISSUES }, creates: [12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tcreated\nclean\n");
  assert.equal(callsTo(stub, "issues/10", "PATCH").length, 0);
  assert.equal(callsTo(stub, "issues/11", "PATCH").length, 0);
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 11, body: "Plain A.\n", title: "Add export button" });
});

// #A is re-lettered onto the issue the record holds under #B.
const RELETTER_ROWS = [
  { tag: "#A", title: "Add export button", body: "Button v2.\n" },
  { tag: "#B", title: "Add audit log", body: "Log.\n" },
];
const RELETTER_WORLD = {
  milestones: [milestone(7, "x")],
  issues: {
    7: [
      { number: 10, title: "Add export helper", body: "Helper.\n" },
      { number: 11, title: "Add export button", body: "Button v1.\n" },
    ],
  },
  creates: [12],
};
const relettered = () =>
  scratch(RELETTER_ROWS, {
    record: { milestone: 7, clean: false, issues: { "#A": { number: 10, body: "Helper.\n" }, "#B": { number: 11, body: "Button v1.\n" } } },
  });

test("a re-lettered match takes its base body from the record entry with the same number, so deploy edits the live body", { skip }, () => {
  const repo = relettered();
  const stub = newStub(table(RELETTER_WORLD));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tcreated\nclean\n");
  assert.deepEqual(callsTo(stub, "issues/11", "PATCH").map(bodyOf), [{ body: "Button v2.\n" }]);
  assert.equal(recordOf(repo).issues["#A"].body, "Button v2.\n");
});

test("a re-lettered match takes its base body from the record entry with the same number, so reconcile patches the live body", { skip }, () => {
  const repo = relettered();
  const stub = newStub(table(RELETTER_WORLD));
  const out = stub.run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tpatched\n"), out.stdout);
  assert.deepEqual(callsTo(stub, "issues/11", "PATCH").map(bodyOf), [{ body: "Button v2.\n" }]);
});

test("an issue renamed on GitHub stays matched through its recorded title: no duplicate, no stray line", { skip }, () => {
  const rows = [{ tag: "#A", title: "Add export button", body: "Plain A.\n" }];
  const repo = scratch(rows);
  const first = deploy(newStub(table({ creates: [10] })), repo);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(recordOf(repo).issues["#A"].title, "Add export button");
  const world = {
    milestones: [milestone(7, "- Wave 1: #10\n")],
    issues: { 7: [{ number: 10, title: "Add CSV export button", body: "Plain A.\n" }] },
  };
  const stub = newStub(table(world));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t10\tmatched\nclean\n");
  assert.equal(callsTo(stub, "issues", "POST").length, 0);
  const again = newStub(table(world)).run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, "#A\t10\tmatched\n");
});

test("a recorded tag now holding other work does not claim its issue: a renamed issue follows its recorded title to the re-lettered row", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Add logging", body: "Log.\n" },
    { tag: "#B", title: "Login form", body: "Form.\n" },
  ];
  const repo = scratch(rows, { record: { milestone: 7, clean: false, issues: { "#A": { number: 5, body: "Form.\n", title: "Login form" } } } });
  const world = {
    milestones: [milestone(7, "- Wave 1: #6, #5\n")],
    issues: {
      7: [
        { number: 5, title: "Sign-in form", body: "Form.\n" },
        { number: 6, title: "Add logging", body: "Log.\n" },
      ],
    },
  };
  const stub = newStub(table(world));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t6\tmatched\n#B\t5\tmatched\nclean\n");
  assert.equal(callsTo(stub, "issues", "POST").length, 0);
  const again = newStub(table(world)).run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, "#A\t6\tmatched\n#B\t5\tmatched\n");
});

// #C parks the work the record holds under #B, and the work it held under #C is gone from the plan.
const PARKED_ROWS = [
  { tag: "#A", title: "Alpha", body: "Alpha.\n" },
  { tag: "#C", title: "Export button", marker: "parked", body: "" },
];
const parkedRepo = () =>
  scratch(PARKED_ROWS, {
    record: {
      milestone: 7,
      clean: false,
      issues: {
        "#B": { number: 6, body: "Export.\n", title: "Export button" },
        "#C": { number: 7, body: "Filter.\n", title: "Old filter" },
      },
    },
  });
const PARKED_WORLD = {
  milestones: [milestone(7, "- Wave 1: #8, #C\n")],
  issues: {
    7: [
      { number: 6, title: "Export button", body: "Export.\n" },
      { number: 7, title: "Old filter", body: "Filter.\n" },
      { number: 8, title: "Alpha", body: "Alpha.\n" },
    ],
  },
};

test("a parked row carries the entry whose recorded title is its own, not the one its tag held, in deploy", { skip }, () => {
  const repo = parkedRepo();
  const out = deploy(newStub(table(PARKED_WORLD)), repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const issues = recordOf(repo).issues;
  assert.deepEqual(Object.keys(issues).sort(), ["#A", "#C"]);
  assert.equal(issues["#C"].number, 6);
});

test("a parked row prints the number its own title was recorded with and its old tag's issue is the stray, in reconcile", { skip }, () => {
  const repo = parkedRepo();
  const out = newStub(table(PARKED_WORLD)).run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(
    out.stdout,
    "#A\t8\tmatched\n#C\t6\tparked\n🔴 Issue #7 Old filter: open in the milestone, and the plan no longer holds it.\n",
  );
});

test("a parked row's carried record entry is dropped when a matched row holds the same number", { skip }, () => {
  const rows = [
    { tag: "#B", title: "Add SSO", marker: "parked", body: "" },
    { tag: "#C", title: "Add audit log", body: "Log.\n" },
  ];
  const repo = scratch(rows, { record: { milestone: 7, clean: false, issues: { "#B": { number: 12, body: "Log.\n" } } } });
  const stub = newStub(
    table({ milestones: [milestone(7, "- Wave 1: #B, #12\n")], issues: { 7: [{ number: 12, title: "Add audit log", body: "Log.\n" }] } }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "🔴 #B Add SSO: no question recorded\n#B\t\tparked\n#C\t12\tmatched\nclean\n");
  const issues = recordOf(repo).issues;
  assert.deepEqual(Object.keys(issues), ["#C"]);
  assert.equal(issues["#C"].number, 12);
});

test("a recorded tag match whose issue has another title falls through to the title match, in reconcile", { skip }, () => {
  const repo = scratch(EXPORT_ROWS, { record: EXPORT_RECORD });
  const stub = newStub(table({ milestones: [milestone(7, "x")], issues: { 7: EXPORT_ISSUES }, creates: [12] }));
  const out = stub.run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.startsWith("#A\t11\tmatched\n#B\t12\tcreated\n"), out.stdout);
  assert.equal(callsTo(stub, "issues/10", "PATCH").length, 0);
});

test("a tag after a letter, a digit or an underscore is no plan tag, and one after a slash or a dot is, in the rewrite and in findTags", () => {
  const numbers = new Map([
    ["#A", 11],
    ["#2", 12],
    ["#B", 13],
  ]);
  const tags = new Set(numbers.keys());
  const rows = [
    ["acme/lib#2", "acme/lib#2", 0],
    ["acme/lib#A", "acme/lib#A", 0],
    ["spec.md#A", "spec.md#A", 0],
    ["guide#A", "guide#A", 0],
    ["https://x.dev/guide#A", "https://x.dev/guide#A", 0],
    ["(#A)", "(#11)", 1],
    ["#A,", "#11,", 1],
    ["see\n#2 and (#2)", "see\n#12 and (#12)", 2],
    ["#A", "#11", 1],
    ["#A/#B", "#11/#13", 2],
    ["docs/#A and v1.#B", "docs/#11 and v1.#13", 2],
    ["_#A_", "_#11_", 1],
    ["_#A", "_#11", 1],
  ];
  for (const [input, expected, count] of rows) {
    assert.equal(rewriteTags(input, numbers), expected, JSON.stringify(input));
    assert.equal(findTags(input, tags).length, count, JSON.stringify(input));
  }
});

test("a closed matched issue that still holds a plan tag ends clean with one warning line", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: 7, clean: false, issues: {} } });
  const stub = newStub(
    table({
      milestones: [milestone(7, "x")],
      issues: { 7: [{ number: 21, title: "First thing", state: "closed", body: "Needs #B still\n" }] },
      labels: ["ui"],
      creates: [22],
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t21\tclosed\n#B\t22\tcreated\nclean\n");
  assert.equal(out.stderr, "deploy: issue #21 is closed and still holds plan tag #B\n");
  assert.equal(recordOf(repo).clean, true);
  assert.equal(callsTo(stub, "issues/21", "PATCH").length, 0);
});

test("--adopt-milestone naming another number than the one the record resolves exits 2 with no write, and the same number deploys", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: 4, clean: false, issues: {} } });
  const stub = newStub(
    table({ milestones: [milestone(4, repo.plan.waves), milestone(9, "other")], issues: { 4: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const refused = deploy(stub, repo, ["--adopt-milestone", "9"]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.equal(lines(refused.stderr).length, 1, refused.stderr);
  assert.match(refused.stderr, /\b4\b.*\b9\b|\b9\b.*\b4\b/);
  assert.deepEqual(writesOf(stub), []);
  const same = deploy(stub, repo, ["--adopt-milestone", "4"]);
  assert.equal(same.status, 0, same.stdout + same.stderr);
  assert.equal(callsTo(stub, "milestones", "POST").length, 0);
  assert.deepEqual(
    callsTo(stub, "issues", "POST").map((c) => bodyOf(c).milestone),
    [4, 4],
  );
});

test("--adopt-milestone naming the milestone the record resolves deploys even when GitHub renamed it", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: 4, clean: false, issues: {} } });
  const stub = newStub(
    table({ milestones: [milestone(4, repo.plan.waves, { title: "Renamed on GitHub" })], issues: { 4: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const out = deploy(stub, repo, ["--adopt-milestone", "4"]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(callsTo(stub, "milestones", "POST").length, 0);
});

test("a second deploy that parks a row keeps its record entry, so reconcile lists it parked with no red line", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Alpha", body: "Plain.\n" },
    { tag: "#B", title: "Beta", body: "Other.\n" },
  ];
  const repo = scratch(rows);
  const first = deploy(newStub(table({ creates: [11, 12] })), repo);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  fs.writeFileSync(
    path.join(repo.dir, repo.planPath),
    planText([rows[0], { tag: "#B", title: "Beta", marker: "parked", body: "" }]),
  );
  const world = {
    milestones: [milestone(7, "- Wave 1: #11, #12\n")],
    issues: { 7: [{ number: 11, title: "Alpha", body: "Plain.\n" }, { number: 12, title: "Beta", body: "Other.\n" }] },
  };
  const second = deploy(newStub(table(world)), repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(Object.keys(recordOf(repo).issues), ["#A", "#B"]);
  const out = newStub(table(world)).run(process.execPath, [SCRIPT, "reconcile", repo.planPath], { cwd: repo.dir });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tmatched\n#B\t12\tparked\n");
});

test("a kill recovery adopts an empty milestone whose description lacks the plan's final newline", { skip }, () => {
  const repo = scratch(AB, { record: { milestone: null, clean: false, issues: {} } });
  const stub = newStub(
    table({ milestones: [milestone(5, repo.plan.waves.replace(/\n+$/, ""))], issues: { 5: [] }, labels: ["ui"], creates: [11, 12] }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(callsTo(stub, "milestones", "POST").length, 0);
  assert.deepEqual(
    callsTo(stub, "issues", "POST").map((c) => bodyOf(c).milestone),
    [5, 5],
  );
});

// ---- pending

const FENCE = "```";
const pending = (repo, args = []) =>
  spawnSync(process.execPath, [SCRIPT, "pending", ...args], { cwd: repo.dir, encoding: "utf8" });
const listed = (out) => lines(out.stdout).map((l) => l.replaceAll("\\", "/"));
const doneRecord = (tags, extra = {}) => ({
  milestone: 7,
  clean: true,
  issues: Object.fromEntries(tags.map((t, i) => [t, { number: 11 + i, body: "x\n" }])),
  ...extra,
});

test("pending lists a plan file with no record, an unclean record or a missing issue number, and not a finished one", () => {
  const absent = scratch(AB);
  const out = pending(absent);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(listed(out), [".milestone-feeder/plan-test.md"]);

  const unclean = scratch(AB, { record: doneRecord(["#A", "#B"], { clean: false }) });
  assert.deepEqual(listed(pending(unclean)), [".milestone-feeder/plan-test.md"]);

  const short = scratch(AB, { record: doneRecord(["#A"]) });
  assert.deepEqual(listed(pending(short)), [".milestone-feeder/plan-test.md"]);

  const done = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const finished = pending(done);
  assert.equal(finished.status, 0, finished.stdout + finished.stderr);
  assert.equal(finished.stdout, "");
});

test("pending asks no issue number of a parked, dropped or dependent row", () => {
  const rows = [
    { tag: "#A", title: "First thing", body: "Plain.\n" },
    { tag: "#P", title: "Parked thing", marker: "parked", body: "" },
    { tag: "#C", title: "Third thing", body: "Intro.\n\n## Dependencies\n\n- Depends on #P - needs it.\n" },
    { tag: "#G", title: "Dropped thing", marker: "dropped - depends on parked #P", body: "" },
  ];
  const done = scratch(rows, { record: doneRecord(["#A"]) });
  assert.equal(pending(done).stdout, "");
  const none = scratch(rows, { record: doneRecord([]) });
  assert.deepEqual(listed(pending(none)), [".milestone-feeder/plan-test.md"]);
});

test("pending lists a plan file that plan-file.js parse rejects, sorts by name and ignores other files", () => {
  const repo = scratch(AB, { name: "plan-b.md" });
  const dir = path.join(repo.dir, ".milestone-feeder");
  fs.writeFileSync(path.join(dir, "plan-a.md"), "not a plan\n");
  fs.writeFileSync(path.join(dir, "notes.md"), "x\n");
  fs.writeFileSync(path.join(dir, "plan-Bad_Name.md"), "x\n");
  fs.writeFileSync(path.join(dir, "deploy-b.json"), JSON.stringify(doneRecord(["#A", "#B"])));
  const out = pending(repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(listed(out), [".milestone-feeder/plan-a.md"]);
  fs.writeFileSync(path.join(dir, "deploy-b.json"), "not json");
  assert.deepEqual(listed(pending(repo)), [".milestone-feeder/plan-a.md", ".milestone-feeder/plan-b.md"]);
});

const ADOPTION = { milestoneNumber: 7, outside: [], rows: [], unheld: [] };

test("a plan file with an adoption section exits 2 before any gh call, naming the file and the adopt skill, with or without --adopt-milestone", { skip }, () => {
  for (const args of [[], ["--adopt-milestone", "7"]]) {
    const repo = scratch(AB, { over: { adoption: ADOPTION } });
    const stub = newStub(table());
    const out = deploy(stub, repo, args);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, "deploy: .milestone-feeder/plan-test.md adopts existing issues, so run /milestone-feeder:adopt\n");
    assert.deepEqual(stub.calls(), []);
    assert.equal(hasRecord(repo), false);
  }
});

test("pending lists no plan file with an adoption section, and still lists one whose section parse rejects", () => {
  for (const record of [undefined, doneRecord([], { clean: false })]) {
    const repo = scratch(AB, { over: { adoption: ADOPTION }, record });
    const out = pending(repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
  }
  const damaged = scratch(AB, { over: { adoption: ADOPTION } });
  const file = path.join(damaged.dir, damaged.planPath);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Adopted milestone: 7", "Adopted milestone: x"));
  assert.deepEqual(listed(pending(damaged)), [".milestone-feeder/plan-test.md"]);
});

test("pending prints nothing and exits 0 with no .milestone-feeder folder, and exits 2 with an argument", () => {
  const dir = temp("pending-");
  const out = spawnSync(process.execPath, [SCRIPT, "pending"], { cwd: dir, encoding: "utf8" });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  const extra = spawnSync(process.execPath, [SCRIPT, "pending", "x"], { cwd: dir, encoding: "utf8" });
  assert.equal(extra.status, 2);
  assert.equal(lines(extra.stderr).length, 1, extra.stderr);
});

test("a run killed after create 3 is listed by pending and the rerun creates only the rest and leaves no plan tag", { skip }, () => {
  const tags = ["#A", "#B", "#C", "#D", "#E"];
  const rows = tags.map((tag, i) => ({ tag, title: `Row ${tag}`, body: `Next is ${tags[(i + 1) % 5]}.\n` }));
  const parsed = parsePlan(planText(rows));
  const first = parsed.issues.slice(0, 3);
  const repo = scratch(rows, {
    record: { milestone: 7, clean: false, issues: Object.fromEntries(first.map((r, i) => [r.tag, { number: 11 + i, body: r.body }])) },
  });
  const before = listed(pending(repo));
  assert.deepEqual(before, [repo.planPath]);
  const known = first.map((r, i) => ({ number: 11 + i, title: r.title, body: r.body }));
  const stub = newStub(table({ milestones: [milestone(7, repo.plan.waves)], issues: { 7: known }, creates: [14, 15] }));
  const out = deploy(stub, repo, [], { planPath: before[0] });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(callsTo(stub, "issues", "POST").map((c) => bodyOf(c).title), ["Row #D", "Row #E"]);
  const tag = /#[A-E](?![A-Za-z0-9_])/;
  for (const call of stub.calls().filter((c) => c.argv[3] === "PATCH")) assert.ok(!tag.test(call.stdin), call.stdin);
  assert.equal(recordOf(repo).clean, true);
  assert.equal(pending(repo).stdout, "");
});

// ---- parked rows

const P_ROWS = [
  { tag: "#A", title: "First thing", body: "Plain row.\n" },
  { tag: "#P", title: "Parked thing", marker: "parked", body: "" },
  { tag: "#C", title: "Third thing", body: "Intro.\n\n## Dependencies\n\n- Depends on #P - needs it.\n" },
  { tag: "#D", title: "Fourth thing", body: "Mentions #P outside the dependency lines.\n\n## Dependencies\n\n- Depends on #A - first.\n" },
];
const RED_LINE = "🔴 #P Parked thing: Which provider?";

function needsFile(repo, entries, name = "needs-product-input-test.md") {
  const head = ["🔴 Needs human input: Test goal", "", "These items blocked the milestone.", "", "| # | Item | Why blocked | Blocks |", "|---|---|---|---|"];
  const body = entries.map(([item, blocks], i) => `| ${i + 1} | ${item} | reason | ${blocks} |`);
  fs.writeFileSync(path.join(repo.dir, ".milestone-feeder", name), `${[...head, ...body].join("\n")}\n`);
}

const statusOf = (out) =>
  Object.fromEntries(
    lines(out.stdout)
      .filter((l) => l.includes("\t"))
      .map((l) => l.split("\t"))
      .map(([tag, number, status]) => [tag, { number, status }]),
  );

test("a plan with one parked row creates the rest, prints the red line, the rows and clean last, and ends clean", { skip }, () => {
  const repo = scratch(P_ROWS);
  needsFile(repo, [["Which provider?", "#P"]]);
  const stub = newStub(table({ creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `${RED_LINE}\n#A\t11\tcreated\n#P\t\tparked\n#C\t\tskipped\n#D\t12\tcreated\nclean\n`);
  assert.deepEqual(callsTo(stub, "issues", "POST").map((c) => bodyOf(c).title), ["First thing", "Fourth thing"]);
  const rec = recordOf(repo);
  assert.equal(rec.clean, true);
  assert.deepEqual(Object.keys(rec.issues), ["#A", "#D"]);
  assert.equal(rec.issues["#D"].body, "Mentions #P outside the dependency lines.\n\n## Dependencies\n\n- Depends on #11 - first.\n");
  assert.deepEqual(bodyOf(callsTo(stub, "milestones/7", "PATCH")[0]), { description: "- Wave 1: #11, #P, #C, #12\n" });
});

test("a row that reaches a parked row through other rows is skipped; a code span, a longer tag and a dropped row are judged as written", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Row A", body: "Plain.\n" },
    { tag: "#P", title: "Row P", marker: "parked", body: "" },
    { tag: "#B", title: "Row B", body: "## Dependencies\n\n- Depends on #P - direct.\n" },
    { tag: "#C", title: "Row C", body: "## Dependencies\n\n- Depends on #A - fine.\n- Depends on #B - through B.\n" },
    { tag: "#E", title: "Row E", body: "## Dependencies\n\n- Not a dependency: `#P`\n" },
    { tag: "#F", title: "Row F", body: "## Dependencies\n\n- Depends on #P1 - another tag.\n" },
    { tag: "#G", title: "Row G", marker: "dropped - depends on parked #P", body: "" },
  ];
  const repo = scratch(rows);
  const stub = newStub(table({ creates: [11, 12, 13] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const got = statusOf(out);
  assert.deepEqual(
    Object.fromEntries(Object.entries(got).map(([t, v]) => [t, v.status])),
    { "#A": "created", "#P": "parked", "#B": "skipped", "#C": "skipped", "#E": "created", "#F": "created", "#G": "skipped" },
  );
  for (const tag of ["#P", "#B", "#C", "#G"]) assert.equal(got[tag].number, "");
  assert.deepEqual(callsTo(stub, "issues", "POST").map((c) => bodyOf(c).title), ["Row A", "Row E", "Row F"]);
  assert.equal(lines(out.stdout).at(-1), "clean");
});

test("a parked row with no report row naming its tag ends its red line in no question recorded, and the first row naming it wins", { skip }, () => {
  const none = scratch(P_ROWS);
  const out = deploy(newStub(table({ creates: [11, 12] })), none);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(lines(out.stdout)[0], "🔴 #P Parked thing: no question recorded");

  const other = scratch(P_ROWS);
  needsFile(other, [["Other question?", "#X"]]);
  assert.equal(lines(deploy(newStub(table({ creates: [11, 12] })), other).stdout)[0], "🔴 #P Parked thing: no question recorded");

  const two = scratch(P_ROWS);
  needsFile(two, [["First question?", "#X, #P"], ["Second question?", "#P"]]);
  assert.equal(lines(deploy(newStub(table({ creates: [11, 12] })), two).stdout)[0], "🔴 #P Parked thing: First question?");
});

// ---- the brief comment

const EPIC = { number: 42, title: "The brief", body: "Brief text.\n" };
const epicRepo = () => {
  const repo = scratch(P_ROWS, { over: { sourceBrief: "epic #42" } });
  needsFile(repo, [["Which provider?", "#P"]]);
  return repo;
};

test("an epic brief gets one comment holding the red lines, read before the first write, and a second deploy posts none", { skip }, () => {
  const repo = epicRepo();
  const stub = newStub(table({ issues: { none: [EPIC] }, creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const posts = callsTo(stub, "issues/42/comments", "POST");
  assert.equal(posts.length, 1);
  assert.deepEqual(bodyOf(posts[0]), { body: `${FENCE}\n${RED_LINE}\n${FENCE}` });
  const argv = stub.argv();
  const read = argv.findIndex((a) => a.length === 2 && a[1] === `${API}issues/42`);
  assert.ok(read >= 0 && read < argv.findIndex(isWrite), "the epic issue is read before the first write");

  const numbers = new Map([["#A", 11], ["#D", 12]]);
  const known = [
    { number: 11, title: "First thing", body: "Plain row.\n" },
    { number: 12, title: "Fourth thing", body: rewriteTags(P_ROWS[3].body, numbers) },
  ];
  const again = newStub(
    table({
      milestones: [milestone(7, rewriteTags(repo.plan.waves, numbers))],
      issues: { 7: known, none: [{ ...EPIC, comments: [{ body: `${FENCE}\n${RED_LINE}\n${FENCE}` }] }] },
    }),
  );
  const second = deploy(again, repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), []);
});

test("a same-body comment of an account without write access does not stop the post", { skip }, () => {
  const repo = epicRepo();
  const body = `${FENCE}\n${RED_LINE}\n${FENCE}`;
  const stub = newStub(table({ issues: { none: [{ ...EPIC, comments: [{ body, author: "stranger" }] }] }, creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(callsTo(stub, "issues/42/comments", "POST").length, 1);
});

test("an epic issue from an account without write access gets no post, one printed line naming it and exit 0", { skip }, () => {
  const repo = epicRepo();
  const stub = newStub(table({ issues: { none: [{ ...EPIC, author: "stranger" }] }, creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(callsTo(stub, "issues/42/comments", "POST").length, 0);
  assert.equal(out.stdout, `${RED_LINE}\n#A\t11\tcreated\n#P\t\tparked\n#C\t\tskipped\n#D\t12\tcreated\nclean\n`);
  assert.equal(lines(out.stderr).length, 1, out.stderr);
  assert.match(out.stderr, /#42/);
  assert.equal(recordOf(repo).clean, true);
});

test("the outside-epic line prints on stderr when a later create fails, beside gh's error", { skip }, () => {
  const repo = epicRepo();
  const stub = newStub(table({ issues: { none: [{ ...EPIC, author: "stranger" }] }, creates: [11, { fail: "HTTP 500: create refused" }] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /deploy: epic #42 holds text from an account without write access; no comment is posted\n/);
  assert.match(out.stderr, /HTTP 500: create refused/);
});

test("a failed comment post exits 4 with gh's error and leaves the record unclean", { skip }, () => {
  const repo = epicRepo();
  const rows = table({ issues: { none: [EPIC] }, creates: [11, 12] });
  rows.unshift({ match: write("issues/42/comments", "POST"), status: 1, stderr: "HTTP 403: comment refused\n" });
  const out = deploy(newStub(rows), repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /HTTP 403: comment refused/);
  assert.equal(recordOf(repo).clean, false);
});

test("a plan with no parked row and an epic brief reads and posts nothing about the epic", { skip }, () => {
  const repo = scratch(AB, { over: { sourceBrief: "epic #42" } });
  const stub = newStub(table({ issues: { none: [EPIC] }, creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(stub.argv().filter((a) => a.some((x) => String(x).includes("issues/42"))).length, 0);
});

// ---- hand checks

const HAND = "## Hand checks\n\n- Open the export on a phone (staging)\n- Buy the test item (store sandbox)\n";
const HAND_COMMENT = HAND.trimEnd();
const HC_ROWS = [
  { tag: "#A", title: "First thing", body: `Needs #B.\n\n${HAND}` },
  { tag: "#B", title: "Second thing", body: "After #A.\n" },
];
const withPosts = (rows, ...numbers) => [...rows, ...numbers.map((n) => ({ match: write(`issues/${n}/comments`, "POST"), stdout: "{}" }))];
const commentPosts = (stub) =>
  stub.calls().filter((c) => /^repos\/\{owner\}\/\{repo\}\/issues\/\d+\/comments$/.test(c.argv[1] ?? "") && isWrite(c.argv));

test("a hand-check section is cut from the issue body, the record and the edit, and posted once as a comment after the body pass", { skip }, () => {
  const repo = scratch(HC_ROWS);
  const stub = newStub(withPosts(table({ creates: [11, 12] }), 11));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tcreated\n#B\t12\tcreated\nclean\n");
  const posts = callsTo(stub, "issues", "POST");
  assert.equal(bodyOf(posts[0]).body, "Needs #B.\n");
  assert.deepEqual(bodyOf(callsTo(stub, "issues/11", "PATCH")[0]), { body: "Needs #12.\n" });
  const comments = commentPosts(stub);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].argv[1], `${API}issues/11/comments`);
  assert.deepEqual(bodyOf(comments[0]), { body: HAND_COMMENT });
  assert.ok(HAND_COMMENT.startsWith("## Hand checks\n"));
  const writes = stub.argv().filter(isWrite);
  const at = writes.findIndex((a) => a[1] === `${API}issues/11/comments`);
  assert.ok(at > writes.findIndex((a) => a[1] === `${API}issues/12` && a[3] === "PATCH"), "the comment follows the body pass");
  assert.deepEqual(recordOf(repo), {
    milestone: 7,
    clean: true,
    issues: {
      "#A": { number: 11, body: "Needs #12.\n", title: "First thing" },
      "#B": { number: 12, body: "After #11.\n", title: "Second thing" },
    },
  });
});

test("a rerun with the same-text comment of an account with write access makes zero writes, and one without write access does not stop the post", { skip }, () => {
  const repo = scratch(HC_ROWS, { record: doneRecord(["#A", "#B"]) });
  const numbers = new Map([
    ["#A", 11],
    ["#B", 12],
  ]);
  const known = (comments) => [
    { number: 11, title: "First thing", body: "Needs #12.\n", comments },
    { number: 12, title: "Second thing", body: "After #11.\n" },
  ];
  const world = (comments) => newStub(table({ milestones: [milestone(7, rewriteTags(repo.plan.waves, numbers))], issues: { 7: known(comments) } }));
  const again = world([{ body: `${HAND_COMMENT}\n` }]);
  const second = deploy(again, repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stdout, "#A\t11\tmatched\n#B\t12\tmatched\nclean\n");
  assert.deepEqual(writesOf(again), []);

  const stranger = world([{ body: HAND_COMMENT, author: "stranger" }]);
  assert.equal(deploy(stranger, repo).status, 0);
  assert.equal(commentPosts(stranger).length, 1);
  assert.equal(commentPosts(stranger)[0].argv[1], `${API}issues/11/comments`);

  const other = world([{ body: `${HAND_COMMENT}\n- Another check` }]);
  assert.equal(deploy(other, repo).status, 0);
  assert.equal(commentPosts(other).length, 1);
});

test("no section, a blank section and a fenced heading make no comment call, and the fenced line stays in the body", { skip }, () => {
  const fenced = "Fence:\n\n```\n## Hand checks\n\n- inside\n```\n";
  const rows = [
    { tag: "#A", title: "First thing", body: "Plain.\n" },
    { tag: "#B", title: "Second thing", body: "After.\n\n## Hand checks\n\n" },
    { tag: "#C", title: "Third thing", body: fenced },
  ];
  const repo = scratch(rows);
  const stub = newStub(withPosts(table({ creates: [11, 12, 13] }), 11, 12, 13));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(commentPosts(stub), []);
  assert.deepEqual(callsTo(stub, "issues", "POST").map((c) => bodyOf(c).body), ["Plain.\n", "After.\n", fenced]);
  assert.equal(recordOf(repo).issues["#C"].body, fenced);
});

test("a matched issue that is closed gets no hand-check comment, as it gets no other write", { skip }, () => {
  const repo = scratch(HC_ROWS, { record: doneRecord(["#A", "#B"]) });
  const stub = newStub(
    table({
      milestones: [milestone(7, "- Wave 1: #11, #12\n")],
      issues: {
        7: [
          { number: 11, title: "First thing", state: "closed", body: "Needs #B.\n" },
          { number: 12, title: "Second thing", body: "After #11.\n" },
        ],
      },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout.split("\n")[0], "#A\t11\tclosed");
  assert.deepEqual(commentPosts(stub), []);
});

test("a failed hand-check post exits 4 with gh's error and its label, and leaves the record unclean", { skip }, () => {
  const repo = scratch(HC_ROWS);
  const rows = withPosts(table({ creates: [11, 12] }), 11);
  rows.unshift({ match: write("issues/11/comments", "POST"), status: 1, stderr: "HTTP 403: comment refused\n" });
  const out = deploy(newStub(rows), repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /deploy: hand checks comment on #11: HTTP 403: comment refused/);
  assert.equal(recordOf(repo).clean, false);
});

const TAGGED = [
  { tag: "#A", title: "First thing", body: "Needs #B.\n\n## Hand checks\n\n- Verify #B on a phone (staging)\n" },
  { tag: "#B", title: "Second thing", body: "After #A.\n" },
];
const TAGGED_COMMENT = "## Hand checks\n\n- Verify #12 on a phone (staging)";

test("a plan tag in a hand check is rewritten to its issue number before the comment is posted", { skip }, () => {
  const repo = scratch(TAGGED);
  const stub = newStub(withPosts(table({ creates: [11, 12] }), 11));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const comments = commentPosts(stub);
  assert.equal(comments.length, 1);
  assert.deepEqual(bodyOf(comments[0]), { body: TAGGED_COMMENT });
});

test("a rerun with the rewritten hand-check comment in place makes zero writes", { skip }, () => {
  const repo = scratch(TAGGED, { record: doneRecord(["#A", "#B"]) });
  const numbers = new Map([
    ["#A", 11],
    ["#B", 12],
  ]);
  const stub = newStub(
    table({
      milestones: [milestone(7, rewriteTags(repo.plan.waves, numbers))],
      issues: {
        7: [
          { number: 11, title: "First thing", body: "Needs #12.\n", comments: [{ body: `${TAGGED_COMMENT}\n` }] },
          { number: 12, title: "Second thing", body: "After #11.\n" },
        ],
      },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(writesOf(stub), []);
});

test("a plan tag that the rewrite leaves in a hand-check comment is named, and the record stays unclean", { skip }, () => {
  // "#2" is rewritten to "#12", which is itself a plan tag, so the posted text still holds one.
  const rows = [
    { tag: "#2", title: "First thing", body: "Hand.\n\n## Hand checks\n\n- Verify #2 on a phone (staging)\n" },
    { tag: "#12", title: "Second thing", body: "Plain.\n" },
  ];
  const repo = scratch(rows);
  const stub = newStub(withPosts(table({ creates: [12, 5] }), 12));
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.deepEqual(bodyOf(commentPosts(stub)[0]), { body: "## Hand checks\n\n- Verify #12 on a phone (staging)" });
  assert.match(out.stderr, /deploy: plan tag #12 is left in the hand checks comment of issue #12, line \d+/);
  assert.equal(recordOf(repo).clean, false);
});

// ---- backlink

const CARD = "https://trello.com/c/abc123";

function backlinkWorld({ description, readFail, writeFail } = {}) {
  const rows = [];
  rows.push(
    writeFail
      ? { match: write("milestones/7", "PATCH"), status: 1, stderr: "HTTP 500: patch refused\n" }
      : { match: write("milestones/7", "PATCH"), stdout: "{}" },
  );
  rows.push(
    readFail
      ? { match: ["api", `${API}milestones/7`], status: 1, stderr: "HTTP 502: bad gateway\n" }
      : { match: ["api", `${API}milestones/7`], stdout: JSON.stringify({ number: 7, title: TITLE, state: "open", description }) },
  );
  return rows;
}

const backlink = (stub, repo, args = []) =>
  stub.run(process.execPath, [SCRIPT, "backlink", repo.planPath, ...args], { cwd: repo.dir });

test("backlink prints the live back-link URL, and nothing when the final line is not one", { skip }, () => {
  const repo = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const withLink = newStub(backlinkWorld({ description: `- Wave 1: #11, #12\n\n<!-- trello: ${CARD} -->\n` }));
  const out = backlink(withLink, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `${CARD}\n`);
  assert.deepEqual(writesOf(withLink), []);
  for (const description of ["- Wave 1: #11, #12\n", `<!-- trello: ${CARD} -->\n\n- Wave 1: #11\n`, ""]) {
    const stub = newStub(backlinkWorld({ description }));
    const none = backlink(stub, repo);
    assert.equal(none.status, 0, none.stdout + none.stderr);
    assert.equal(none.stdout, "");
    assert.deepEqual(writesOf(stub), []);
  }
});

test("backlink with a URL writes the back-link as the final line, alone in an empty description, and writes nothing when one is final", { skip }, () => {
  const repo = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const line = `<!-- trello: ${CARD} -->`;
  const stub = newStub(backlinkWorld({ description: "- Wave 1: #11, #12\n" }));
  const out = backlink(stub, repo, [CARD]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(bodyOf(callsTo(stub, "milestones/7", "PATCH")[0]), { description: `- Wave 1: #11, #12\n\n${line}` });

  const empty = newStub(backlinkWorld({ description: "" }));
  assert.equal(backlink(empty, repo, [CARD]).status, 0);
  assert.deepEqual(bodyOf(callsTo(empty, "milestones/7", "PATCH")[0]), { description: line });

  const has = newStub(backlinkWorld({ description: `- Wave 1: #11, #12\n\n${line}\n` }));
  assert.equal(backlink(has, repo, [CARD]).status, 0);
  assert.deepEqual(writesOf(has), []);
});

test("backlink exits 2 for no record, no milestone number or a URL that is not a Trello card, and 4 for a failed call", { skip }, () => {
  const none = scratch(AB);
  const stub = newStub(backlinkWorld({ description: "" }));
  const noRecord = backlink(stub, none);
  assert.equal(noRecord.status, 2, noRecord.stdout + noRecord.stderr);
  assert.equal(lines(noRecord.stderr).length, 1, noRecord.stderr);
  const unnumbered = scratch(AB, { record: doneRecord([], { milestone: null }) });
  assert.equal(backlink(stub, unnumbered).status, 2);
  const repo = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  for (const url of ["http://trello.com/c/abc123", "https://example.com/c/abc123", `${CARD} --> x`, `${CARD}?x=1`, "--force"])
    assert.equal(backlink(stub, repo, [url]).status, 2, url);
  assert.deepEqual(stub.calls(), []);
  const read = backlink(newStub(backlinkWorld({ readFail: true })), repo);
  assert.equal(read.status, 4, read.stdout + read.stderr);
  assert.match(read.stderr, /HTTP 502/);
  const write = backlink(newStub(backlinkWorld({ description: "x\n", writeFail: true })), repo, [CARD]);
  assert.equal(write.status, 4, write.stdout + write.stderr);
  assert.match(write.stderr, /HTTP 500/);
});

// ---- repo groups

const RA = "o/a";
const RB = "o/b";
const GROUP_ROWS = [
  { tag: "#A", title: "First thing", repo: RA, body: "Needs #B.\n" },
  { tag: "#B", title: "Second thing", repo: RA, labels: ["ui"], body: "After #A.\n" },
  { tag: "#C", title: "Third thing", repo: RB, labels: ["risk:heavy"], body: "Plain.\n" },
];
const groupOver = (over = {}) => ({
  waves: "",
  home: RA,
  repos: [
    { repo: RA, role: "app", waves: "- Wave 1: #A, #B\n" },
    { repo: RB, role: "service", waves: "- Wave 1: #C\n" },
  ],
  ...over,
});
const groupScratch = (rows = GROUP_ROWS, { over, ...opts } = {}) => scratch(rows, { ...opts, over: groupOver(over) });

const groupTable = (a = {}, b = {}) => [...scoped(RA, table(a)), ...scoped(RB, table(b))];
const wr = (repo, p, method) => ["api", `repos/${repo}/${p}`, "--method", method, "--input", "-"];
const callsIn = (stub, repo, p, method) => stub.calls().filter((c) => JSON.stringify(c.argv) === JSON.stringify(wr(repo, p, method)));
const touches = (stub, repo) => stub.argv().filter((a) => a.join("\0").includes(repo));
const noPlaceholder = (stub) => stub.argv().every((a) => a.every((x) => !/\{(owner|repo)\}/.test(x)));
const stderrLines = (out) => lines(out.stderr);
const entryOf = (tags, extra = {}) => ({
  milestone: 7,
  clean: true,
  issues: Object.fromEntries(tags.map((t, i) => [t, { number: 11 + i, body: "x\n" }])),
  ...extra,
});

const GROUP_RECORD = {
  repos: {
    [RA]: {
      milestone: 7,
      clean: true,
      issues: {
        "#A": { number: 11, body: "Needs #12.\n", title: "First thing" },
        "#B": { number: 12, body: "After #11.\n", title: "Second thing" },
      },
    },
    [RB]: { milestone: 3, clean: true, issues: { "#C": { number: 21, body: "Plain.\n", title: "Third thing" } } },
  },
};
const GROUP_LIVE = [
  { milestones: [milestone(7, "- Wave 1: #11, #12\n")], issues: { 7: [{ number: 11, title: "First thing", body: "Needs #12.\n" }, { number: 12, title: "Second thing", body: "After #11.\n" }] } },
  { milestones: [milestone(3, "- Wave 1: #21\n")], issues: { 3: [{ number: 21, title: "Third thing", body: "Plain.\n" }] } },
];

test("a plan with repo groups deploys each repo in order, scoped to it, and ends clean", { skip }, () => {
  const repo = groupScratch();
  const stub = newStub(groupTable({ labels: ["ui"], creates: [11, 12] }, { creates: [21], milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\n#B\t12\tcreated\nrepo\t${RB}\n#C\t21\tcreated\nclean\n`);
  assert.equal(out.stderr, "");
  const calls = stub.calls().filter((c) => isWrite(c.argv));
  assert.deepEqual(
    calls.map((c) => (c.argv[0] === "label" ? "label" : c.argv[1])),
    [
      `repos/${RA}/milestones`, `repos/${RA}/issues`, `repos/${RA}/issues`, `repos/${RA}/issues/11`, `repos/${RA}/issues/12`, `repos/${RA}/milestones/7`,
      `repos/${RB}/milestones`, "label", `repos/${RB}/issues`, `repos/${RB}/milestones/3`,
    ],
  );
  // One title in both repos, and each repo's own waves as the description.
  assert.deepEqual(bodyOf(calls[0]), { title: TITLE, description: "- Wave 1: #A, #B\n" });
  assert.deepEqual(bodyOf(calls[5]), { description: "- Wave 1: #11, #12\n" });
  assert.deepEqual(bodyOf(calls[6]), { title: TITLE, description: "- Wave 1: #C\n" });
  assert.deepEqual(bodyOf(calls[8]), { title: "Third thing", body: "Plain.\n", labels: ["risk:heavy"], milestone: 3 });
  assert.deepEqual(bodyOf(calls[9]), { description: "- Wave 1: #21\n" });
  const risk = LABELS.find((l) => l.name === "risk:heavy");
  assert.deepEqual(calls[7].argv, ["label", "create", "risk:heavy", "--color", risk.color, "--description", risk.description, "--repo", RB]);
  assert.ok(noPlaceholder(stub), "no argument holds {owner} or {repo}");
  assert.ok(stub.argv().filter((a) => a[0] !== "api").every((a) => a.at(-2) === "--repo"));
  assert.deepEqual(recordOf(repo), GROUP_RECORD);

  const again = newStub(groupTable(...GROUP_LIVE));
  const second = deploy(again, repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stdout, `repo\t${RA}\n#A\t11\tmatched\n#B\t12\tmatched\nrepo\t${RB}\n#C\t21\tmatched\nclean\n`);
  assert.deepEqual(writesOf(again), []);
  assert.deepEqual(recordOf(repo), GROUP_RECORD);
});

test("a failure in a later repo leaves the earlier repos alone, the rerun makes only what that repo lacks and the record keeps its other keys", { skip }, () => {
  const repo = groupScratch();
  const first = newStub(groupTable({ labels: ["ui"], creates: [11, 12] }, { labels: ["risk:heavy"], milestoneCreate: 3, creates: [{ fail: "HTTP 500: create refused" }] }));
  const out = deploy(first, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\n#B\t12\tcreated\nrepo\t${RB}\n`);
  assert.match(out.stderr, /#C/);
  assert.match(out.stderr, /HTTP 500: create refused/);
  assert.deepEqual(recordOf(repo), {
    repos: { [RA]: GROUP_RECORD.repos[RA], [RB]: { milestone: 3, clean: false, issues: {} } },
  });

  const kept = recordOf(repo);
  kept.card = "https://trello.com/c/abc123";
  kept.repos[RA].note = "kept";
  fs.writeFileSync(repo.recordFile, JSON.stringify(kept));
  const second = newStub(
    groupTable(GROUP_LIVE[0], { labels: ["risk:heavy"], milestones: [milestone(3, "- Wave 1: #C\n")], issues: { 3: [] }, creates: [21] }),
  );
  const resumed = deploy(second, repo);
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.deepEqual(
    writesOf(second).map((a) => a[1]),
    [`repos/${RB}/issues`, `repos/${RB}/milestones/3`],
  );
  assert.equal(callsIn(second, RB, "milestones", "POST").length, 0);
  const done = recordOf(repo);
  assert.equal(done.card, "https://trello.com/c/abc123");
  assert.equal(done.repos[RA].note, "kept");
  assert.deepEqual(done.repos[RB], GROUP_RECORD.repos[RB]);
});

test("a plan tag left in a body in one repo ends the run with exit 4 and deploys no later repo; a failed call in the first repo does the same", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Alpha", repo: RA, body: "See #B.\n" },
    { tag: "#B", title: "Beta", repo: RA, body: "Plain.\n" },
    { tag: "#C", title: "Gamma", repo: RB, body: "Plain.\n" },
  ];
  const repo = groupScratch(rows, { record: { repos: { [RA]: { milestone: 7, clean: false, issues: {} } } } });
  const stub = newStub(
    groupTable({
      milestones: [milestone(7, "- Wave 1: #41, #42\n")],
      issues: { 7: [{ number: 41, title: "Alpha", body: "hand edited, mentions #B\n" }, { number: 42, title: "Beta", body: "Plain.\n" }] },
    }),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t41\tkept\n#B\t42\tmatched\n`);
  assert.match(out.stderr, /#B.*issue #41.*line 1/);
  assert.deepEqual(touches(stub, RB), []);
  assert.equal(recordOf(repo).repos[RA].clean, false);
  assert.equal(Object.hasOwn(recordOf(repo).repos, RB), false);

  const failing = groupScratch();
  const failed = newStub(groupTable({ milestoneFail: true }));
  const bad = deploy(failed, failing);
  assert.equal(bad.status, 4, bad.stdout + bad.stderr);
  assert.equal(bad.stdout, `repo\t${RA}\n`);
  assert.match(bad.stderr, /milestone create/);
  assert.deepEqual(touches(failed, RB), []);
  assert.deepEqual(recordOf(failing), { repos: { [RA]: { milestone: null, clean: false, issues: {} } } });
});

test("a repo with no recorded milestone and exact-title milestones ends the run with exit 3 after its repo line, and --adopt-milestone names a milestone of the first repo with no number", { skip }, () => {
  const repo = groupScratch();
  const stub = newStub(groupTable({ labels: ["ui"], creates: [11, 12] }, { milestones: [milestone(5, "a"), milestone(6, "b", { state: "closed" })] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.equal(
    out.stdout,
    `repo\t${RA}\n#A\t11\tcreated\n#B\t12\tcreated\nrepo\t${RB}\n` +
      `${RB}: milestone #5 (open) has the plan's exact title; rerun with --adopt-milestone 5 to adopt it\n` +
      `${RB}: milestone #6 (closed) has the plan's exact title; rerun with --adopt-milestone 6 to adopt it\n`,
  );
  assert.equal(out.stderr, "");
  assert.deepEqual(writesOf(stub).filter((a) => a[1].startsWith(`repos/${RB}/`)), []);
  assert.deepEqual(Object.keys(recordOf(repo).repos), [RA]);

  const adopt = newStub(
    groupTable(GROUP_LIVE[0], { labels: ["risk:heavy"], milestones: [milestone(5, "a"), milestone(6, "b", { state: "closed" })], issues: { 5: [] }, creates: [21] }),
  );
  const adopted = deploy(adopt, repo, ["--adopt-milestone", "5"]);
  assert.equal(adopted.status, 0, adopted.stdout + adopted.stderr);
  assert.deepEqual(callsIn(adopt, RB, "issues", "POST").map((c) => bodyOf(c).milestone), [5]);
  assert.equal(callsIn(adopt, RB, "milestones", "POST").length, 0);
  assert.deepEqual(writesOf(adopt).filter((a) => a[1].startsWith(`repos/${RA}/`)), []);
  assert.equal(recordOf(repo).repos[RB].milestone, 5);

  // Every entry holds a number, so the first repo takes the flag and a number that differs from its own exits 2.
  const held = groupScratch(GROUP_ROWS, { record: { repos: { [RA]: { milestone: 7, clean: true, issues: {} }, [RB]: { milestone: 3, clean: false, issues: {} } } } });
  for (const number of ["9", "3"]) {
    const refused = newStub(groupTable({ milestones: [milestone(7, "x")], issues: { 7: [] } }, { milestones: [milestone(3, "y")], issues: { 3: [] } }));
    const bad = deploy(refused, held, ["--adopt-milestone", number]);
    assert.equal(bad.status, 2, bad.stdout + bad.stderr);
    assert.equal(stderrLines(bad).length, 1, bad.stderr);
    assert.deepEqual(writesOf(refused), []);
    assert.deepEqual(touches(refused, RB), []);
  }
});

test("a repo whose rows are all parked or skipped still gets its milestone and repo line and creates no issue", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First thing", repo: RA, body: "Plain row.\n" },
    { tag: "#P", title: "Parked thing", repo: RB, marker: "parked", body: "" },
    { tag: "#S", title: "Skipped thing", repo: RB, body: "## Dependencies\n\n- Depends on #P - needs it.\n" },
  ];
  const over = {
    repos: [
      { repo: RA, role: "app", waves: "- Wave 1: #A\n" },
      { repo: RB, role: "service", waves: "- Wave 1: #P, #S\n" },
    ],
  };
  const repo = groupScratch(rows, { over });
  needsFile(repo, [["Which provider?", "#P"]]);
  const stub = newStub(groupTable({ creates: [11] }, { milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\nrepo\t${RB}\n${RED_LINE}\n#P\t\tparked\n#S\t\tskipped\nclean\n`);
  assert.equal(callsIn(stub, RB, "milestones", "POST").length, 1);
  assert.equal(callsIn(stub, RB, "issues", "POST").length, 0);
  assert.deepEqual(recordOf(repo).repos[RB], { milestone: 3, clean: true, issues: {} });
});

test("each repo's milestone description is its own waves with its issue numbers and keeps its final back-link", { skip }, () => {
  const repo = groupScratch(GROUP_ROWS, {
    record: {
      repos: { [RA]: GROUP_RECORD.repos[RA], [RB]: { milestone: 3, clean: false, issues: {} } },
    },
  });
  const stub = newStub(
    groupTable(
      { milestones: [milestone(7, `- Wave 1: #11, #12\n\n${BACKLINK}`)], issues: GROUP_LIVE[0].issues },
      { labels: ["risk:heavy"], milestones: [milestone(3, `legacy\n\n${BACKLINK}`)], issues: GROUP_LIVE[1].issues },
    ),
  );
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(
    writesOf(stub).map((a) => a[1]),
    [`repos/${RB}/milestones/3`],
  );
  assert.deepEqual(bodyOf(callsIn(stub, RB, "milestones/3", "PATCH")[0]), { description: `- Wave 1: #21\n\n${BACKLINK}` });
});

const G_ROWS = [
  { tag: "#A", title: "First thing", repo: RA, body: "Plain row.\n" },
  { tag: "#P", title: "Parked thing", repo: RA, marker: "parked", body: "" },
  { tag: "#D", title: "Fourth thing", repo: RB, body: "Plain.\n" },
  { tag: "#Q", title: "Other parked thing", repo: RB, marker: "parked", body: "" },
];
const RED_Q = "🔴 #Q Other parked thing: Which store?";

test("a plan with repo groups reads its epic once in the home repo before any write and posts one comment holding every repo's red lines", { skip }, () => {
  const over = {
    sourceBrief: "epic #42",
    repos: [
      { repo: RA, role: "app", waves: "- Wave 1: #A, #P\n" },
      { repo: RB, role: "service", waves: "- Wave 1: #D, #Q\n" },
    ],
  };
  const repo = groupScratch(G_ROWS, { over });
  needsFile(repo, [["Which provider?", "#P"], ["Which store?", "#Q"]]);
  const stub = newStub(groupTable({ issues: { none: [EPIC] }, creates: [11] }, { creates: [21], milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(
    out.stdout,
    `repo\t${RA}\n${RED_LINE}\n#A\t11\tcreated\n#P\t\tparked\nrepo\t${RB}\n${RED_Q}\n#D\t21\tcreated\n#Q\t\tparked\nclean\n`,
  );
  const body = `${FENCE}\n${RED_LINE}\n${RED_Q}\n${FENCE}`;
  const posts = callsIn(stub, RA, "issues/42/comments", "POST");
  assert.equal(posts.length, 1);
  assert.deepEqual(bodyOf(posts[0]), { body });
  assert.equal(stub.argv().filter((a) => a[1]?.endsWith("/issues/42/comments") && isWrite(a)).length, 1);
  const argv = stub.argv();
  const reads = argv.map((a, i) => [a, i]).filter(([a]) => a.length === 2 && a[1] === `repos/${RA}/issues/42`);
  assert.equal(reads.length, 1);
  assert.ok(reads[0][1] < argv.findIndex(isWrite), "the epic is read before the first write");
  const graphql = argv.filter((a) => a[1] === "graphql");
  assert.ok(graphql.length > 0 && graphql.every((a) => a.includes("owner=o") && a.includes("repo=a")));
  assert.ok(noPlaceholder(stub));

  const known = newStub(
    groupTable(
      { milestones: [milestone(7, "- Wave 1: #11, #P\n")], issues: { 7: [{ number: 11, title: "First thing", body: "Plain row.\n" }], none: [{ ...EPIC, comments: [{ body }] }] } },
      { milestones: [milestone(3, "- Wave 1: #21, #Q\n")], issues: { 3: [{ number: 21, title: "Fourth thing", body: "Plain.\n" }] } },
    ),
  );
  const again = deploy(known, repo);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(writesOf(known), []);
});

test("a record whose shape differs from the plan's exits 2 with one stderr line and no gh call", { skip }, () => {
  const plain = groupScratch(GROUP_ROWS, { record: { milestone: 7, clean: true, issues: {} } });
  const grouped = scratch(AB, { record: { repos: {} } });
  for (const repo of [plain, grouped]) {
    const stub = newStub(table());
    const out = deploy(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(stderrLines(out).length, 1, out.stderr);
    assert.match(out.stderr, /deploy-test\.json does not match the repo groups of the plan/);
    assert.deepEqual(stub.calls(), []);
  }
});

test("a plan whose repo is outside <owner>/<name> exits 2 with one stderr line naming it and no gh call", { skip }, () => {
  const repo = groupScratch();
  const file = path.join(repo.dir, repo.planPath);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll(`### Repo: ${RB}`, `### Repo: ${RB}!`));
  const stub = newStub(groupTable());
  const out = deploy(stub, repo);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(stderrLines(out).length, 1, out.stderr);
  assert.ok(out.stderr.includes(`${RB}!`), out.stderr);
  assert.deepEqual(stub.calls(), []);
});

test("a roadmap manifest that names a plan with repo groups exits 2 with one stderr line naming the plan file and no gh call", { skip }, () => {
  const repo = groupScratch();
  const stub = newStub(groupTable());
  const manifest = renderManifest(
    normalize({
      slug: "test",
      source: "inline",
      brief: "Brief.\n",
      parentTitle: "Build the thing",
      parentIntro: "Roadmap of the thing, built in the order shown.",
      milestones: [{ name: "Part 1", title: TITLE, position: 1, briefSlice: "Slice 1", planFile: repo.planPath, rationale: "unchanged" }],
    }),
  );
  fs.writeFileSync(path.join(repo.dir, ".milestone-feeder", "roadmap-test.md"), manifest);
  const roadmap = deploy(stub, repo, [], { planPath: ".milestone-feeder/roadmap-test.md" });
  assert.equal(roadmap.status, 2, roadmap.stdout + roadmap.stderr);
  assert.equal(stderrLines(roadmap).length, 1, roadmap.stderr);
  assert.ok(roadmap.stderr.includes("plan-test.md"), roadmap.stderr);
  assert.deepEqual(stub.calls(), []);
});

test("pending lists a plan with repo groups until its record holds a clean entry with every issue number for each repo", () => {
  const listedFor = (record) => listed(pending(groupScratch(GROUP_ROWS, { record })));
  const plan = [".milestone-feeder/plan-test.md"];
  assert.deepEqual(listed(pending(groupScratch())), plan);
  assert.deepEqual(listedFor({ repos: { [RA]: entryOf(["#A", "#B"]) } }), plan);
  assert.deepEqual(listedFor({ repos: { [RA]: entryOf(["#A", "#B"]), [RB]: entryOf(["#C"], { clean: false }) } }), plan);
  assert.deepEqual(listedFor({ repos: { [RA]: entryOf(["#A", "#B"]), [RB]: entryOf([]) } }), plan);
  assert.deepEqual(listedFor(entryOf(["#A", "#B", "#C"])), plan);
  assert.equal(pending(groupScratch(GROUP_ROWS, { record: { repos: { [RA]: entryOf(["#A", "#B"]), [RB]: entryOf(["#C"]) } } })).stdout, "");
  assert.deepEqual(listed(pending(scratch(AB, { record: { repos: {} } }))), plan);
});

const groupRecord = (extra = {}) => ({ repos: { [RA]: entryOf([], { milestone: 9 }), [RB]: entryOf([]), ...extra } });

test("backlink with --repo reads and writes the back-link of that repo's recorded milestone", { skip }, () => {
  const repo = groupScratch(GROUP_ROWS, { record: groupRecord() });
  const link = `<!-- trello: ${CARD} -->`;
  const read = newStub(scoped(RB, backlinkWorld({ description: `- Wave 1: #21\n\n${link}\n` })));
  const out = backlink(read, repo, ["--repo", RB]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `${CARD}\n`);
  assert.deepEqual(read.argv(), [["api", `repos/${RB}/milestones/7`]]);

  const written = newStub(scoped(RB, backlinkWorld({ description: "- Wave 1: #21\n" })));
  const set = backlink(written, repo, [CARD, "--repo", RB]);
  assert.equal(set.status, 0, set.stdout + set.stderr);
  assert.deepEqual(bodyOf(callsIn(written, RB, "milestones/7", "PATCH")[0]), { description: `- Wave 1: #21\n\n${link}` });
  assert.deepEqual(touches(written, RA), []);
  assert.ok(noPlaceholder(written));
});

test("backlink exits 2 with one stderr line and no gh call for a repo record with no --repo, a --repo that names no entry or a plain record, an entry with no milestone number and a --repo outside the pattern", { skip }, () => {
  const stub = newStub(scoped(RB, backlinkWorld({ description: "" })));
  const grouped = groupScratch(GROUP_ROWS, { record: groupRecord() });
  const plain = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const unnumbered = groupScratch(GROUP_ROWS, { record: groupRecord({ [RA]: entryOf([], { milestone: null }) }) });
  const cases = [
    [grouped, []],
    [grouped, ["--repo", "o/c"]],
    [plain, ["--repo", RA]],
    [unnumbered, ["--repo", RA]],
    [grouped, ["--repo", "bad"]],
    [grouped, ["--repo", "o/a b"]],
    [grouped, ["--repo", "-o/a"]],
    [grouped, ["--repo"]],
  ];
  for (const [repo, args] of cases) {
    const out = backlink(stub, repo, args);
    assert.equal(out.status, 2, `${args.join(" ")}: ${out.stdout}${out.stderr}`);
    assert.equal(stderrLines(out).length, 1, out.stderr);
  }
  assert.deepEqual(stub.calls(), []);
  const usage = stub.run(process.execPath, [SCRIPT, "backlink"], { cwd: grouped.dir });
  assert.equal(usage.status, 2);
  assert.ok(usage.stderr.includes("backlink <plan file> [--repo <owner>/<name>] [<card url>]"), usage.stderr);
});

// ---- cross-repo references

const XHAND = "## Hand checks\n\n- Verify o/a#A on a phone (staging)\n";
const XBODY = "Needs o/a#A.\n\n## Dependencies\n\n- Depends on o/a#A - the API.\n";
const XTARGET = "Needs o/a#11.\n\n## Dependencies\n\n- Depends on o/a#11 - the API.\n";
const XCOMMENT = "## Hand checks\n\n- Verify o/a#11 on a phone (staging)";
const XROWS = [
  { tag: "#A", title: "First thing", repo: RA, body: "Plain.\n" },
  { tag: "#C", title: "Third thing", repo: RB, body: `${XBODY}\n${XHAND}` },
];
const xScratch = (rows = XROWS, opts = {}) =>
  groupScratch(rows, {
    ...opts,
    over: { repos: [{ repo: RA, role: "app", waves: "- Wave 1: #A\n" }, { repo: RB, role: "service", waves: "- Wave 1: #C\n" }] },
  });
const xRecord = (b = {}) => ({
  repos: {
    [RA]: { milestone: 7, clean: true, issues: { "#A": { number: 11, body: "Plain.\n", title: "First thing" } } },
    [RB]: { milestone: 3, clean: false, issues: {}, ...b },
  },
});
const xLiveA = { milestones: [milestone(7, "- Wave 1: #11\n")], issues: { 7: [{ number: 11, title: "First thing", body: "Plain.\n" }] } };

test("a cross-repo reference is read whole: the rewrite keeps its owner and name and puts the number after the hash, and a string the tag set does not hold stays", () => {
  const numbers = new Map([
    ["#A", 11],
    ["o/a#A", 12],
    ["o/lib.v2#B", 14],
  ]);
  const tags = new Set(numbers.keys());
  const rows = [
    ["Depends on o/a#A - the API.", "Depends on o/a#12 - the API.", 1],
    ["(o/a#A) and o/a#A,", "(o/a#12) and o/a#12,", 2],
    ["see o/a#A and #A", "see o/a#12 and #11", 2],
    ["o/lib.v2#B", "o/lib.v2#14", 1],
    ["o/a#A_", "o/a#12_", 1],
    ["`o/a#A` and ``x ` o/a#A``", "`o/a#A` and ``x ` o/a#A``", 0],
    [`${F}\no/a#A\n${F}\no/a#A`, `${F}\no/a#A\n${F}\no/a#12`, 1],
    ["o/c#A and o/a#Z and o/a#AB and o/a#A1", "o/c#A and o/a#Z and o/a#AB and o/a#A1", 0],
    ["xo/a#A", "xo/a#A", 0],
    ["x-o/a#A", "x-o/a#A", 0],
    ["x.o/a#A", "x.o/a#A", 0],
    ["x_o/a#A", "x_o/a#A", 0],
    ["x/o/a#A", "x/o/a#A", 0],
    ["https://github.com/o/a#A", "https://github.com/o/a#A", 0],
    ["docs/#A", "docs/#11", 1],
  ];
  for (const [input, expected, count] of rows) {
    assert.equal(rewriteTags(input, numbers), expected, JSON.stringify(input));
    assert.equal(findTags(input, tags).length, count, JSON.stringify(input));
  }
  assert.deepEqual(findTags("a\n\nDepends on o/lib.v2#B\n", tags), [{ tag: "o/lib.v2#B", line: 3 }]);
  // A key with no number is found and left as written.
  const bare = new Map([["#A", 11]]);
  assert.equal(rewriteTags("o/a#A and #A", bare), "o/a#A and #11");
  assert.deepEqual(findTags("o/a#A", new Set(["o/a#A"])), [{ tag: "o/a#A", line: 1 }]);
});

test("a body and a hand-check comment get the number the earlier repo's record entry holds, and a rerun makes zero writes", { skip }, () => {
  const repo = xScratch();
  const first = newStub([...scoped(RA, table({ creates: [11] })), ...scoped(RB, withPosts(table({ creates: [21], milestoneCreate: 3 }), 21))]);
  const out = deploy(first, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\nrepo\t${RB}\n#C\t21\tcreated\nclean\n`);
  assert.equal(out.stderr, "");
  assert.equal(bodyOf(callsIn(first, RB, "issues", "POST")[0]).body, XBODY);
  assert.deepEqual(bodyOf(callsIn(first, RB, "issues/21", "PATCH")[0]), { body: XTARGET });
  assert.deepEqual(bodyOf(callsIn(first, RB, "issues/21/comments", "POST")[0]), { body: XCOMMENT });
  assert.equal(recordOf(repo).repos[RB].issues["#C"].body, XTARGET);
  assert.equal(recordOf(repo).repos[RB].clean, true);
  assert.ok(noPlaceholder(first));
  const kept = recordOf(repo);

  const live = { milestones: [milestone(3, "- Wave 1: #21\n")], issues: { 3: [{ number: 21, title: "Third thing", body: XTARGET, comments: [{ body: `${XCOMMENT}\n` }] }] } };
  const again = newStub(groupTable(xLiveA, live));
  const second = deploy(again, repo);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stdout, `repo\t${RA}\n#A\t11\tmatched\nrepo\t${RB}\n#C\t21\tmatched\nclean\n`);
  assert.deepEqual(writesOf(again), []);
  assert.deepEqual(recordOf(repo), kept);
});

test("a row whose cross-repo Depends on line names a parked or skipped row of an earlier repo is skipped, through any chain of rows", { skip }, () => {
  const rows = [
    { tag: "#A", title: "Row A", repo: RA, body: "Plain.\n" },
    { tag: "#P", title: "Row P", repo: RA, marker: "parked", body: "" },
    { tag: "#B", title: "Row B", repo: RA, body: "## Dependencies\n\n- Depends on #P - direct.\n" },
    { tag: "#C", title: "Row C", repo: RB, body: "## Dependencies\n\n- Depends on o/a#P - parked.\n" },
    { tag: "#D", title: "Row D", repo: RB, body: "## Dependencies\n\n- Depends on #C - through C.\n" },
    { tag: "#E", title: "Row E", repo: RB, body: "## Dependencies\n\n- Depends on o/a#B - skipped in the earlier repo.\n" },
    { tag: "#F", title: "Row F", repo: RB, body: "## Dependencies\n\n- Depends on o/a#A - built.\n" },
    { tag: "#G", title: "Row G", repo: RB, body: "## Dependencies\n\n- Not a dependency: `o/a#P`\n" },
  ];
  const repo = groupScratch(rows, {
    over: { repos: [{ repo: RA, role: "app", waves: "- Wave 1: #A\n" }, { repo: RB, role: "service", waves: "- Wave 1: #F, #G\n" }] },
  });
  const stub = newStub(groupTable({ creates: [11] }, { creates: [21, 22], milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(
    out.stdout,
    [
      `repo\t${RA}`, "🔴 #P Row P: no question recorded", "#A\t11\tcreated", "#P\t\tparked", "#B\t\tskipped",
      `repo\t${RB}`, "#C\t\tskipped", "#D\t\tskipped", "#E\t\tskipped", "#F\t21\tcreated", "#G\t22\tcreated", "clean",
    ].join("\n") + "\n",
  );
  assert.deepEqual(callsIn(stub, RB, "issues", "POST").map((c) => bodyOf(c).title), ["Row F", "Row G"]);
  assert.deepEqual(bodyOf(callsIn(stub, RB, "issues/21", "PATCH")[0]), { body: "## Dependencies\n\n- Depends on o/a#11 - built.\n" });
  assert.equal(callsIn(stub, RB, "issues/22", "PATCH").length, 0);
});

test("a cross-repo reference the rewrite leaves in a body or a hand-check comment is named, ends the run with exit 4 and leaves the record unclean", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First thing", repo: RA, body: "Intro.\n\n## Dependencies\n\n- Depends on o/b#C - a later repo.\n\n## Hand checks\n\n- Verify o/b#C on a phone (staging)\n" },
    { tag: "#C", title: "Third thing", repo: RB, body: "Plain.\n" },
  ];
  const repo = xScratch(rows);
  const stub = newStub([...scoped(RA, withPosts(table({ creates: [11] }), 11)), ...scoped(RB, table({}))]);
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(
    out.stderr,
    "deploy: plan tag o/b#C is left in issue #11, line 5\ndeploy: plan tag o/b#C is left in the hand checks comment of issue #11, line 3\n",
  );
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\n`);
  assert.ok(!lines(out.stdout).includes("clean"));
  assert.equal(recordOf(repo).repos[RA].clean, false);
  assert.deepEqual(touches(stub, RB), []);

  // A live body that was kept still holds the reference, and a reference to an earlier repo's row is named too.
  const edited = xScratch(XROWS, { record: xRecord({ issues: { "#C": { number: 21, body: "old\n", title: "Third thing" } } }) });
  const live = { milestones: [milestone(3, "- Wave 1: #21\n")], issues: { 3: [{ number: 21, title: "Third thing", body: "hand edited, mentions o/a#A\n" }] } };
  const keptStub = newStub(groupTable(xLiveA, live));
  const kept = deploy(keptStub, edited);
  assert.equal(kept.status, 4, kept.stdout + kept.stderr);
  assert.equal(kept.stderr, "deploy: plan tag o/a#A is left in issue #21, line 1\n");
  assert.equal(kept.stdout, `repo\t${RA}\n#A\t11\tmatched\nrepo\t${RB}\n#C\t21\tkept\n`);
  assert.equal(callsIn(keptStub, RB, "issues/21", "PATCH").length, 0);
  assert.equal(recordOf(edited).repos[RB].clean, false);
});

test("a bare tag of another repo's row left in a body is named, ends the run with exit 4 and leaves the record unclean", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First thing", repo: RA, body: "Plain.\n" },
    { tag: "#C", title: "Third thing", repo: RB, body: "Needs #A and `#A`.\n" },
  ];
  const repo = xScratch(rows);
  const stub = newStub(groupTable({ creates: [11] }, { creates: [21], milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(out.stderr, "deploy: plan tag #A is left in issue #21, line 1\n");
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tcreated\nrepo\t${RB}\n#C\t21\tcreated\n`);
  assert.equal(recordOf(repo).repos[RB].clean, false);
  assert.equal(callsIn(stub, RB, "issues/21", "PATCH").length, 0);
});

test("a cross-repo reference in a code span or a fence, to the row's own repo or to a repo or tag the plan does not hold is left as written and not reported", { skip }, () => {
  const body = [
    "Own `o/b#C`, own o/b#C, other repo o/z#A, other tag o/a#Z, longer o/a#AB.",
    "",
    "```",
    "Depends on o/a#A",
    "```",
    "",
    "Code `o/a#A` stays.",
    "",
  ].join("\n");
  const rows = [
    { tag: "#A", title: "First thing", repo: RA, body: "Plain.\n" },
    { tag: "#C", title: "Third thing", repo: RB, body },
  ];
  const repo = xScratch(rows);
  const stub = newStub(groupTable({ creates: [11] }, { creates: [21], milestoneCreate: 3 }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(lines(out.stdout).at(-1), "clean");
  assert.equal(bodyOf(callsIn(stub, RB, "issues", "POST")[0]).body, body);
  assert.equal(callsIn(stub, RB, "issues/21", "PATCH").length, 0);
  assert.equal(recordOf(repo).repos[RB].issues["#C"].body, body);
});

test("a closed matched issue that still holds a cross-repo reference ends clean with one warning line", { skip }, () => {
  const repo = xScratch(XROWS, { record: xRecord() });
  const live = { milestones: [milestone(3, "x")], issues: { 3: [{ number: 21, title: "Third thing", state: "closed", body: "Needs o/a#A still\n" }] } };
  const stub = newStub(groupTable(xLiveA, live));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `repo\t${RA}\n#A\t11\tmatched\nrepo\t${RB}\n#C\t21\tclosed\nclean\n`);
  assert.equal(out.stderr, "deploy: issue #21 is closed and still holds plan tag o/a#A\n");
  assert.equal(recordOf(repo).repos[RB].clean, true);
  assert.equal(callsIn(stub, RB, "issues/21", "PATCH").length, 0);
});

test("a plan with no repo groups leaves a cross-repo reference as written, with the calls of a plain run", { skip }, () => {
  const rows = [
    { tag: "#A", title: "First thing", body: "Needs o/a#A and o/a#B.\n" },
    { tag: "#B", title: "Second thing", body: "Plain.\n" },
  ];
  const repo = scratch(rows);
  const stub = newStub(table({ creates: [11, 12] }));
  const out = deploy(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#A\t11\tcreated\n#B\t12\tcreated\nclean\n");
  assert.equal(out.stderr, "");
  assert.equal(bodyOf(callsTo(stub, "issues", "POST")[0]).body, "Needs o/a#A and o/a#B.\n");
  assert.equal(callsTo(stub, "issues/11", "PATCH").length, 0);
});

// ---- parent

const HOME = RA;
const PARENT = 900;
const CROSS_LABEL = "md-cross-repo";
const issueUrl = (repo, n) => `https://github.com/${repo}/issues/${n}`;
const ALL_URLS = [issueUrl(RA, 11), issueUrl(RA, 12), issueUrl(RB, 21)];
const PARENT_BODY = `Test goal\n\n## Repos\n\n- ${RA}\n- ${RB}`;
const CARD_LINE = `<!-- trello: ${CARD} -->`;
const PARENT_ROWS = [
  { tag: "#A", title: "First thing", repo: RA, body: "Plain.\n" },
  { tag: "#P", title: "Parked thing", repo: RA, marker: "parked", body: "" },
  { tag: "#S", title: "Held thing", repo: RA, body: "Needs it.\n\n## Dependencies\n\n- Depends on #P - needs it.\n" },
  { tag: "#D", title: "Fourth thing", repo: RB, body: "Plain.\n" },
  { tag: "#Q", title: "Other parked thing", repo: RB, marker: "parked", body: "" },
];

const parentJson = (p) => ({
  number: p.number,
  id: 1000 + p.number,
  state: p.state ?? "open",
  title: p.title ?? TITLE,
  user: { login: p.author ?? "ken" },
  created_at: "2026-01-01T00:00:00Z",
});

// The home repo's side of a parent run: the parents the label lists (`unlisted` keeps one out of that list, so only the record key finds it), the labels the repo has and the failures. A write row comes before the read row whose argv is its prefix.
function parentWorld(w = {}) {
  const parents = w.parents ?? [];
  const made = w.created ?? PARENT;
  const rows = [];
  for (const p of parents) rows.push({ match: write(`issues/${p.number}`, "PATCH"), stdout: "{}" });
  rows.push({
    match: write("issues", "POST"),
    ...(w.createFail ? { status: 1, stderr: "HTTP 422: create refused\n" } : { stdout: JSON.stringify({ number: made }) }),
  });
  rows.push({ match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"], stdout: pages((w.labels ?? [CROSS_LABEL]).map((name) => ({ name }))) });
  rows.push({ match: ["label", "create"], stdout: "" });
  rows.push({
    match: ["api", `${API}issues?labels=${CROSS_LABEL}&state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages(parents.filter((p) => !p.unlisted).map(parentJson)),
  });
  for (const p of parents) {
    rows.push({ match: ["api", `${API}issues/${p.number}`], stdout: JSON.stringify(parentJson(p)) });
    rows.push(...factsRows(parentJson(p), { body: p.body ?? "", author: p.author }));
    rows.push({ match: ["api", `${API}issues/${p.number}/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages((p.subs ?? []).map((html_url) => ({ html_url }))) });
  }
  rows.push(...permissionRows({ ken: "write", stranger: "none" }));
  for (const url of w.linkFail ?? [])
    rows.push({ match: ["issue", "edit", String(w.linkParent ?? made), "--repo", HOME, "--add-sub-issue", url], status: 1, stderr: "HTTP 422: refused\n" });
  rows.push({ match: ["issue", "edit"], stdout: "" });
  return scoped(HOME, rows);
}

const liveParent = (over = {}) => ({ number: PARENT, body: PARENT_BODY, subs: ALL_URLS, ...over });
const linkArgv = (parent, repo, n) => ["issue", "edit", String(parent), "--repo", HOME, "--add-sub-issue", issueUrl(repo, n)];
const subLinks = (stub) => stub.argv().filter((a) => a[0] === "issue" && a[1] === "edit");
const parentWrites = (stub) => stub.argv().filter((a) => isWrite(a) || (a[0] === "issue" && a[1] === "edit"));
const parentRun = (stub, repo, args = []) => stub.run(process.execPath, [SCRIPT, "parent", repo.planPath, ...args], { cwd: repo.dir });
const parentScratch = (record = GROUP_RECORD, rows = GROUP_ROWS, over) => groupScratch(rows, { record, over });
const patchesOf = (stub, n = PARENT) => callsIn(stub, HOME, `issues/${n}`, "PATCH");

test("parent creates one issue in the home repo with the goal and the repo list, links each deployed issue and records the parent number", { skip }, () => {
  const repo = parentScratch();
  const stub = newStub(parentWorld());
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tcreated\nclean\n`);
  assert.equal(out.stderr, "");
  const created = callsIn(stub, HOME, "issues", "POST");
  assert.equal(created.length, 1);
  assert.deepEqual(bodyOf(created[0]), { title: TITLE, body: PARENT_BODY, labels: [CROSS_LABEL] });
  assert.deepEqual(subLinks(stub), [linkArgv(PARENT, RA, 11), linkArgv(PARENT, RA, 12), linkArgv(PARENT, RB, 21)]);
  assert.deepEqual(recordOf(repo), { ...GROUP_RECORD, parent: PARENT });
});

test("parent creates the label md-cross-repo before the parent when the home repo has none, from a constant that leaves labels.json alone", { skip }, () => {
  const { CROSS_REPO_LABEL } = require("../scripts/lib/deploy-core.js");
  const epic = LABELS.find((l) => l.name === "md-epic");
  assert.deepEqual(CROSS_REPO_LABEL, { name: CROSS_LABEL, color: epic.color, description: "Cross-repo parent issue" });
  assert.equal(LABELS.length, 10);
  assert.ok(!LABELS.some((l) => l.name === CROSS_LABEL));

  const repo = parentScratch();
  const stub = newStub(parentWorld({ labels: [] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const writes = parentWrites(stub);
  assert.deepEqual(writes[0], ["label", "create", CROSS_LABEL, "--color", "FBCA04", "--description", "Cross-repo parent issue", "--repo", HOME]);
  assert.deepEqual(writes[1], wr(HOME, "issues", "POST"));
  const present = newStub(parentWorld());
  assert.equal(parentRun(present, parentScratch()).status, 0);
  assert.equal(present.argv().filter((a) => a[0] === "label").length, 0);
});

test("parent body is the goal and one line per repo in the order of the plan's repos, and each repo's issues are linked in record order", { skip }, () => {
  const over = {
    repos: [
      { repo: RB, role: "service", waves: "- Wave 1: #C\n" },
      { repo: RA, role: "app", waves: "- Wave 1: #A, #B\n" },
    ],
  };
  const record = {
    repos: {
      [RA]: { milestone: 7, clean: true, issues: { "#B": { number: 12, body: "x\n", title: "Second thing" }, "#A": { number: 11, body: "x\n", title: "First thing" } } },
      [RB]: GROUP_RECORD.repos[RB],
    },
  };
  const repo = parentScratch(record, GROUP_ROWS, over);
  const stub = newStub(parentWorld());
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(bodyOf(callsIn(stub, HOME, "issues", "POST")[0]).body, `Test goal\n\n## Repos\n\n- ${RB}\n- ${RA}`);
  assert.deepEqual(subLinks(stub), [linkArgv(PARENT, RB, 21), linkArgv(PARENT, RA, 12), linkArgv(PARENT, RA, 11)]);
});

test("parent never links a parked or skipped row, whose record entry only holds its issue", { skip }, () => {
  const over = {
    repos: [
      { repo: RA, role: "app", waves: "- Wave 1: #A, #P, #S\n" },
      { repo: RB, role: "service", waves: "- Wave 1: #D, #Q\n" },
    ],
  };
  const entry = (n, title) => ({ number: n, body: "x\n", title });
  const record = {
    repos: {
      [RA]: { milestone: 7, clean: true, issues: { "#A": entry(11, "First thing"), "#P": entry(12, "Parked thing"), "#S": entry(13, "Held thing") } },
      [RB]: { milestone: 3, clean: true, issues: { "#D": entry(21, "Fourth thing"), "#Q": entry(22, "Other parked thing") } },
    },
  };
  const repo = parentScratch(record, PARENT_ROWS, over);
  const stub = newStub(parentWorld());
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(subLinks(stub), [linkArgv(PARENT, RA, 11), linkArgv(PARENT, RB, 21)]);
});

test("every gh call of parent is scoped to the home repo: api paths name it and every other call takes --repo", { skip }, () => {
  const repo = parentScratch();
  const stub = newStub(parentWorld({ labels: [] }));
  const out = parentRun(stub, repo, [CARD]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(noPlaceholder(stub), "no argument holds {owner} or {repo}");
  assert.ok(stub.argv().length > 5);
  for (const argv of stub.argv()) {
    if (argv[0] === "api") {
      if (argv[1] === "graphql") assert.ok(argv.includes("owner=o") && argv.includes("repo=a"), JSON.stringify(argv));
      else assert.ok(argv[1].startsWith(`repos/${HOME}/`), JSON.stringify(argv));
    } else {
      assert.equal(argv[argv.indexOf("--repo") + 1], HOME, JSON.stringify(argv));
    }
  }
  assert.deepEqual(subLinks(stub)[0].slice(0, 5), ["issue", "edit", String(PARENT), "--repo", HOME]);
});

test("a rerun matches the parent by the record key, even when the label lists none, and writes nothing when the body is equal and every issue is linked", { skip }, () => {
  const record = { ...GROUP_RECORD, parent: PARENT };
  const repo = parentScratch(record);
  const listed = newStub(parentWorld({ parents: [liveParent()] }));
  const out = parentRun(listed, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(parentWrites(listed), []);
  assert.deepEqual(recordOf(repo), record);

  const kept = newStub(parentWorld({ parents: [liveParent({ unlisted: true })] }));
  const byKey = parentRun(kept, repo);
  assert.equal(byKey.status, 0, byKey.stdout + byKey.stderr);
  assert.equal(byKey.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(parentWrites(kept), []);
});

test("a rerun adds only the issues the parent's sub-issues do not list by html_url", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const stub = newStub(parentWorld({ parents: [liveParent({ subs: [issueUrl(RA, 11)] })] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(subLinks(stub), [linkArgv(PARENT, RA, 12), linkArgv(PARENT, RB, 21)]);
  assert.equal(stub.argv().filter((a) => a[1] === `repos/${HOME}/issues/${PARENT}/sub_issues?per_page=100`).length, 1);
  assert.deepEqual(patchesOf(stub), []);
});

test("a rerun treats a sub-issue URL that GitHub lists in another letter case than the plan writes as linked", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const stub = newStub(parentWorld({ parents: [liveParent({ subs: ALL_URLS.map((u) => u.replace("/o/", "/O/")) })] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(subLinks(stub), []);
});

test("a record without the key parent still finds the parent by the label and the exact title, so no second parent is made", { skip }, () => {
  const repo = parentScratch(GROUP_RECORD);
  const other = { number: 880, title: "Another plan", body: "Other.\n", subs: [] };
  const stub = newStub(parentWorld({ parents: [other, liveParent()] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.equal(callsIn(stub, HOME, "issues", "POST").length, 0);
  assert.deepEqual(parentWrites(stub), []);
  assert.equal(recordOf(repo).parent, PARENT);

  // The deploy and backlink subcommands read a record that holds the key and keep it.
  const keyed = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const second = deploy(newStub(groupTable(...GROUP_LIVE)), keyed);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stdout, `repo\t${RA}\n#A\t11\tmatched\n#B\t12\tmatched\nrepo\t${RB}\n#C\t21\tmatched\nclean\n`);
  assert.deepEqual(recordOf(keyed), { ...GROUP_RECORD, parent: PARENT });
  const link = backlink(newStub(scoped(RA, backlinkWorld({ description: `- Wave 1: #11, #12\n\n${CARD_LINE}\n` }))), keyed, ["--repo", RA]);
  assert.equal(link.status, 0, link.stdout + link.stderr);
  assert.equal(link.stdout, `${CARD}\n`);
});

test("a labelled issue with the exact title from an account without write access is not matched, so a new parent is created", { skip }, () => {
  const repo = parentScratch(GROUP_RECORD);
  const outsider = { number: PARENT, author: "stranger", body: "Planted.\n", subs: [] };
  const stub = newStub(parentWorld({ parents: [outsider], created: 901 }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t901\tcreated\nclean\n`);
  assert.deepEqual(patchesOf(stub), []);
  assert.deepEqual(subLinks(stub), [linkArgv(901, RA, 11), linkArgv(901, RA, 12), linkArgv(901, RB, 21)]);
  assert.equal(recordOf(repo).parent, 901);
});

test("a matched parent whose body differs gets one body write that keeps its final back-link line", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const stub = newStub(parentWorld({ parents: [liveParent({ body: `Old text.\n\n${CARD_LINE}\n` })] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(patchesOf(stub).length, 1);
  assert.deepEqual(bodyOf(patchesOf(stub)[0]), { body: `${PARENT_BODY}\n\n${CARD_LINE}` });
  assert.equal(parentWrites(stub).length, 1);

  const plain = newStub(parentWorld({ parents: [liveParent({ body: "Old text.\n" })] }));
  assert.equal(parentRun(plain, repo).status, 0);
  assert.deepEqual(bodyOf(patchesOf(plain)[0]), { body: PARENT_BODY });
  assert.equal(parentWrites(plain).length, 1);

  const same = newStub(parentWorld({ parents: [liveParent({ body: `${PARENT_BODY}\n\n${CARD_LINE}\n` })] }));
  assert.equal(parentRun(same, repo).status, 0);
  assert.deepEqual(parentWrites(same), []);
});

test("at most 100 issues are linked, counting those the parent lists, and the rest are left out before the parent line", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const foreign = Array.from({ length: 99 }, (_, i) => issueUrl("o/c", 1000 + i));
  const stub = newStub(parentWorld({ parents: [liveParent({ subs: foreign })] }));
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `2 left out\nparent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(subLinks(stub), [linkArgv(PARENT, RA, 11)]);

  const full = newStub(parentWorld({ parents: [liveParent({ subs: [...foreign, issueUrl("o/c", 2000)] })] }));
  const none = parentRun(full, repo);
  assert.equal(none.stdout, `3 left out\nparent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(subLinks(full), []);
});

test("a record whose repo entries hold no built issue still creates the parent, links nothing and prints no left out line", { skip }, () => {
  const record = { repos: { [RA]: { milestone: 7, clean: false, issues: {} }, [RB]: { milestone: 3, clean: false, issues: {} } } };
  const repo = parentScratch(record);
  const stub = newStub(parentWorld());
  const out = parentRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tcreated\nclean\n`);
  assert.deepEqual(subLinks(stub), []);
  assert.equal(recordOf(repo).parent, PARENT);
});

test("a closed parent prints closed, exits 4 and makes no write", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const stub = newStub(parentWorld({ parents: [liveParent({ state: "closed", body: "Old.\n" })] }));
  const out = parentRun(stub, repo, [CARD]);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(out.stdout, `parent\t${PARENT}\tclosed\n`);
  assert.equal(out.stderr, `deploy: parent #${PARENT} is closed; it is not reopened and gets no write\n`);
  assert.deepEqual(parentWrites(stub), []);
});

test("a card URL ends the body of a new parent with the back-link line and appends it to a matched parent that has none", { skip }, () => {
  const created = newStub(parentWorld());
  const repo = parentScratch();
  const out = parentRun(created, repo, [CARD]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(bodyOf(callsIn(created, HOME, "issues", "POST")[0]).body, `${PARENT_BODY}\n\n${CARD_LINE}`);

  const matched = newStub(parentWorld({ parents: [liveParent()] }));
  const second = parentRun(matched, parentScratch({ ...GROUP_RECORD, parent: PARENT }), [CARD]);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(second.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(bodyOf(patchesOf(matched)[0]), { body: `${PARENT_BODY}\n\n${CARD_LINE}` });
  assert.equal(parentWrites(matched).length, 1);
});

test("a final back-link line on a matched parent is left as it is, whether or not a card URL is given", { skip }, () => {
  const repo = parentScratch({ ...GROUP_RECORD, parent: PARENT });
  const other = "<!-- trello: https://trello.com/c/other1 -->";
  for (const args of [[], [CARD]]) {
    const stub = newStub(parentWorld({ parents: [liveParent({ body: `${PARENT_BODY}\n\n${other}\n` })] }));
    const out = parentRun(stub, repo, args);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
    assert.deepEqual(parentWrites(stub), []);
  }
});

test("a card URL that is not a Trello card exits 2 before any gh call", { skip }, () => {
  const repo = parentScratch();
  const stub = newStub([]);
  for (const url of ["http://trello.com/c/abc123", "https://example.com/c/abc123", `${CARD}?x=1`, "not a url"]) {
    const out = parentRun(stub, repo, [url]);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stderr, `deploy: not a Trello card URL: ${url}\n`);
  }
  assert.deepEqual(stub.calls(), []);
});

test("a plan with no repo groups and a missing or empty deploy record each exit 2 before any gh call, with the text of that case", { skip }, () => {
  const stub = newStub([]);
  const plain = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const none = parentRun(stub, plain);
  assert.equal(none.status, 2, none.stdout + none.stderr);
  assert.equal(none.stderr, `deploy: ${plain.planPath} has no repo groups\n`);

  const missing = groupScratch();
  const absent = parentRun(stub, missing);
  assert.equal(absent.status, 2, absent.stdout + absent.stderr);
  assert.equal(absent.stderr, `deploy: no deployed repos in the deploy record of ${missing.planPath}\n`);
  const empty = parentScratch({ repos: {} });
  const noEntry = parentRun(stub, empty);
  assert.equal(noEntry.status, 2, noEntry.stdout + noEntry.stderr);
  assert.equal(noEntry.stderr, `deploy: no deployed repos in the deploy record of ${empty.planPath}\n`);
  assert.deepEqual(stub.calls(), []);
});

test("a failed gh call exits 4 with its message, the record keeps the parent number and the next run adds only the missing links", { skip }, () => {
  const repo = parentScratch();
  const failing = newStub(parentWorld({ linkFail: [issueUrl(RA, 12)] }));
  const out = parentRun(failing, repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /^deploy: .*HTTP 422: refused\n$/);
  assert.deepEqual(subLinks(failing), [linkArgv(PARENT, RA, 11), linkArgv(PARENT, RA, 12)]);
  assert.equal(recordOf(repo).parent, PARENT);

  const resumed = newStub(parentWorld({ parents: [liveParent({ subs: [issueUrl(RA, 11)] })] }));
  const again = parentRun(resumed, repo);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, `parent\t${PARENT}\tmatched\nclean\n`);
  assert.deepEqual(subLinks(resumed), [linkArgv(PARENT, RA, 12), linkArgv(PARENT, RB, 21)]);

  const refused = parentScratch();
  const noParent = parentRun(newStub(parentWorld({ createFail: true })), refused);
  assert.equal(noParent.status, 4, noParent.stdout + noParent.stderr);
  assert.match(noParent.stderr, /^deploy: parent create: HTTP 422: create refused\n$/);
  assert.equal(Object.hasOwn(recordOf(refused), "parent"), false);
});

test("a record without the key parent reads as a deploy record, a bad parent value does not, and a wrong argument count exits 2 with the usage line", { skip }, () => {
  const stub = newStub(parentWorld());
  assert.equal(parentRun(stub, parentScratch()).status, 0);
  for (const bad of [0, -1, 1.5, "9", null]) {
    const repo = parentScratch({ ...GROUP_RECORD, parent: bad });
    const out = parentRun(newStub([]), repo);
    assert.equal(out.status, 2, `${bad}: ${out.stdout}${out.stderr}`);
    assert.match(out.stderr, /is not a deploy record/);
  }
  const repo = parentScratch();
  const calls = newStub([]);
  const run = (args) => calls.run(process.execPath, [SCRIPT, "parent", ...args], { cwd: repo.dir });
  for (const args of [[], [repo.planPath, CARD, "extra"], [""]]) {
    const out = run(args);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.ok(out.stderr.startsWith("usage: deploy.js"), out.stderr);
    assert.ok(out.stderr.includes("deploy.js parent <plan file> [<card url>]"), out.stderr);
  }
  assert.deepEqual(calls.calls(), []);
});

// ---- parent-card

const CARD_B = "https://trello.com/c/def456";
const MILESTONES = { [RA]: 7, [RB]: 3 };
const cardRecord = (extra = {}) => ({ ...GROUP_RECORD, parent: PARENT, ...extra });
const cardScratch = (record = cardRecord(), over) => groupScratch(GROUP_ROWS, { record, over });
const cardRun = (stub, repo, args = []) => stub.run(process.execPath, [SCRIPT, "parent-card", repo.planPath, ...args], { cwd: repo.dir });
const cardLine = (url) => `<!-- trello: ${url} -->`;
const msUrl = (repo, n) => `https://github.com/${repo}/milestone/${n}`;
const CARD_HEAD = "| Repo | Role | Milestone card | Milestone |\n| --- | --- | --- | --- |";
const cardRow = (repo, role, card, n) => `| ${repo} | ${role} | ${card} | ${msUrl(repo, n)} |`;

// Each repo's milestone read, `live` holding the description by repo and `failing` the repos whose read fails.
function cardWorld({ live = {}, failing = [], numbers = MILESTONES } = {}) {
  return Object.entries(numbers).flatMap(([repo, n]) => {
    const argv = ["api", `${API}milestones/${n}`];
    return scoped(repo, [
      failing.includes(repo)
        ? { match: argv, status: 1, stderr: "HTTP 502: bad gateway\n" }
        : { match: argv, stdout: JSON.stringify({ number: n, title: TITLE, state: "open", description: live[repo] }) },
    ]);
  });
}

const cardBlocks = (head, rows, summary = "Test goal") => `${head}\n\nSummary: ${summary}\n\n${CARD_HEAD}\n${rows.join("\n")}\n`;
const PARENT_LINE = `Parent issue: ${issueUrl(HOME, PARENT)}`;
const ROW_A = (card = "") => cardRow(RA, "app", card, 7);
const ROW_B = (card = "") => cardRow(RB, "service", card, 3);

test("parent-card prints the parent issue and planning card lines, the summary and the table as three blocks ended by one newline", { skip }, () => {
  const repo = cardScratch(cardRecord(), { planningCard: CARD });
  const stub = newStub(cardWorld({ live: { [RA]: `- Wave 1: #11, #12\n\n${cardLine(CARD)}\n`, [RB]: `- Wave 1: #21\n\n${cardLine(CARD_B)}\n` } }));
  const out = cardRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(out.stdout, cardBlocks(`${PARENT_LINE}\nPlanning card: ${CARD}`, [ROW_A(CARD), ROW_B(CARD_B)]));
  assert.equal(out.stdout.split("\n\n").length, 3);
  assert.ok(out.stdout.endsWith("|\n") && !out.stdout.endsWith("\n\n"));
});

test("parent-card prints the header row, the separator row and one row per repo in the order of the plan's repos", { skip }, () => {
  const over = {
    repos: [
      { repo: RB, role: "service", waves: "- Wave 1: #C\n" },
      { repo: RA, role: "app", waves: "- Wave 1: #A, #B\n" },
    ],
  };
  const stub = newStub(cardWorld());
  const out = cardRun(stub, cardScratch(cardRecord(), over));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const table = out.stdout.split("\n\n")[2].split("\n");
  assert.deepEqual(table, [...CARD_HEAD.split("\n"), ROW_B(), ROW_A(), ""]);
  assert.deepEqual(stub.argv(), [["api", `repos/${RB}/milestones/3`], ["api", `repos/${RA}/milestones/7`]]);
});

test("parent-card writes each pipe of a role and of a card URL as an escaped pipe, so no pipe ends its cell", { skip }, () => {
  const piped = "https://trello.com/c/ab|cd";
  const over = {
    repos: [
      { repo: RA, role: "app | web", waves: "- Wave 1: #A, #B\n" },
      { repo: RB, role: "a||b", waves: "- Wave 1: #C\n" },
    ],
  };
  const stub = newStub(cardWorld({ live: { [RA]: cardLine(piped) } }));
  const out = cardRun(stub, cardScratch(cardRecord(), over));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const rows = out.stdout.split("\n\n")[2].split("\n").slice(2, 4);
  assert.deepEqual(rows, [cardRow(RA, "app \\| web", "https://trello.com/c/ab\\|cd", 7), cardRow(RB, "a\\|\\|b", "", 3)]);
});

test("parent-card takes the card URL from the final line of a milestone description when that line is a back-link, and leaves the cell empty otherwise", { skip }, () => {
  const live = {
    [RA]: `${cardLine(CARD)}\n\n- Wave 1: #11\n`,
    [RB]: `- Wave 1: #21\n\n${cardLine(CARD_B)} trailing\n`,
  };
  const cells = (description) => {
    const out = cardRun(newStub(cardWorld({ live: { [RA]: description, [RB]: description } })), cardScratch());
    assert.equal(out.status, 0, out.stdout + out.stderr);
    return out.stdout.split("\n\n")[2].split("\n").slice(2, 4);
  };
  const out = cardRun(newStub(cardWorld({ live })), cardScratch());
  assert.deepEqual(out.stdout.split("\n\n")[2].split("\n").slice(2, 4), [ROW_A(), ROW_B()]);
  for (const description of ["", null, undefined, "\n", "- Wave 1: #11\n"]) assert.deepEqual(cells(description), [ROW_A(), ROW_B()], String(description));
  assert.deepEqual(cells(`x\r\n\r\n${cardLine(CARD)}\r\n`), [ROW_A(CARD), ROW_B(CARD)]);
});

test("parent-card names the home repo, the parent number and each milestone number as the record holds them", { skip }, () => {
  const record = { parent: 41, repos: { [RA]: entryOf([], { milestone: 5 }), [RB]: entryOf([], { milestone: 6 }) } };
  const stub = newStub(cardWorld({ numbers: { [RA]: 5, [RB]: 6 } }));
  const out = cardRun(stub, cardScratch(record));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, cardBlocks(`Parent issue: ${issueUrl(HOME, 41)}`, [cardRow(RA, "app", "", 5), cardRow(RB, "service", "", 6)]));
  assert.ok(!/\b(900|7|3)\b/.test(out.stdout.replace(/Test goal/, "")), out.stdout);
  const home = cardScratch(cardRecord(), { home: RB });
  const other = cardRun(newStub(cardWorld()), home);
  assert.equal(other.stdout.split("\n")[0], `Parent issue: ${issueUrl(RB, PARENT)}`);
});

test("a plan with no planning card prints no Planning card line, and a repo with no back-link keeps its row with an empty card cell", { skip }, () => {
  const out = cardRun(newStub(cardWorld({ live: { [RA]: cardLine(CARD) } })), cardScratch());
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(!out.stdout.includes("Planning card:"), out.stdout);
  assert.equal(out.stdout, cardBlocks(PARENT_LINE, [ROW_A(CARD), ROW_B()]));
  assert.ok(out.stdout.includes(`| ${RB} | service |  | ${msUrl(RB, 3)} |`), out.stdout);
});

test("a rerun after a milestone gains a back-link prints that URL in its row, and a rerun with nothing changed prints the same bytes", { skip }, () => {
  const repo = cardScratch();
  const before = cardRun(newStub(cardWorld({ live: { [RA]: "- Wave 1: #11\n" } })), repo);
  const after = cardRun(newStub(cardWorld({ live: { [RA]: `- Wave 1: #11\n\n${cardLine(CARD)}\n`, [RB]: "- Wave 1: #21\n" } })), repo);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.equal(after.status, 0, after.stdout + after.stderr);
  assert.ok(before.stdout.includes(ROW_A()) && !before.stdout.includes(CARD));
  assert.ok(after.stdout.includes(ROW_A(CARD)) && after.stdout.includes(ROW_B()));
  const again = cardRun(newStub(cardWorld({ live: { [RA]: `- Wave 1: #11\n\n${cardLine(CARD)}\n`, [RB]: "- Wave 1: #21\n" } })), repo);
  assert.equal(again.stdout, after.stdout);
});

test("parent-card makes no write call and leaves the deploy record and the plan file byte-identical", { skip }, () => {
  const repo = cardScratch(cardRecord(), { planningCard: CARD });
  const record = fs.readFileSync(repo.recordFile);
  const plan = fs.readFileSync(path.join(repo.dir, repo.planPath));
  const stub = newStub(cardWorld({ live: { [RA]: cardLine(CARD) } }));
  const out = cardRun(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(stub.argv(), [["api", `repos/${RA}/milestones/7`], ["api", `repos/${RB}/milestones/3`]]);
  assert.deepEqual(stub.argv().filter((a) => isWrite(a) || a.includes("--method") || a[0] === "label"), []);
  assert.ok(noPlaceholder(stub));
  assert.ok(fs.readFileSync(repo.recordFile).equals(record));
  assert.ok(fs.readFileSync(path.join(repo.dir, repo.planPath)).equals(plan));
});

test("parent-card exits 2 with one stderr line and no gh call for a plan with no repo groups", { skip }, () => {
  const plain = scratch(AB, { record: doneRecord(["#A", "#B"]) });
  const stub = newStub(cardWorld());
  const out = cardRun(stub, plain);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr, `deploy: no repo groups in ${plain.planPath}\n`);
  assert.deepEqual(stub.calls(), []);
});

test("parent-card exits 2 with one stderr line and no gh call for a missing deploy record or a record with no parent number", { skip }, () => {
  const stub = newStub(cardWorld());
  for (const repo of [groupScratch(), cardScratch(GROUP_RECORD), cardScratch(groupRecord())]) {
    const out = cardRun(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, `deploy: no parent issue number in the deploy record of ${repo.planPath}\n`);
  }
  assert.deepEqual(stub.calls(), []);
});

test("parent-card exits 2 with one stderr line and no gh call for a repo with no milestone number in its record entry", { skip }, () => {
  const stub = newStub(cardWorld());
  const unnumbered = cardScratch({ parent: PARENT, repos: { [RA]: entryOf([], { milestone: 7 }), [RB]: entryOf([], { milestone: null }) } });
  const absent = cardScratch({ parent: PARENT, repos: { [RA]: entryOf([], { milestone: 7 }) } });
  const first = cardScratch({ parent: PARENT, repos: { [RB]: entryOf([], { milestone: 3 }) } });
  for (const [repo, name] of [[unnumbered, RB], [absent, RB], [first, RA]]) {
    const out = cardRun(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, `deploy: no milestone number in the deploy record of ${repo.planPath} for ${name}\n`);
  }
  assert.deepEqual(stub.calls(), []);
});

test("parent-card exits 2 with one stderr line and no gh call for a repo that is not an owner and a name of GitHub's form, a dot name included", { skip }, () => {
  const stub = newStub(cardWorld());
  for (const name of [".", ".."]) {
    const over = {
      repos: [
        { repo: RA, role: "app", waves: "- Wave 1: #A, #B\n" },
        { repo: `o/${name}`, role: "dots", waves: "" },
      ],
    };
    const repo = cardScratch(cardRecord(), over);
    const out = cardRun(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, `deploy: not a repo name: o/${name}\n`);
  }
  assert.deepEqual(stub.calls(), []);
});

test("a failed milestone read exits 4 with one stderr line holding gh's error and prints nothing on stdout", { skip }, () => {
  for (const failing of [[RA], [RB], [RA, RB]]) {
    const out = cardRun(newStub(cardWorld({ failing, live: { [RA]: cardLine(CARD) } })), cardScratch(cardRecord(), { planningCard: CARD }));
    assert.equal(out.status, 4, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
    assert.equal(stderrLines(out).length, 1, out.stderr);
    assert.match(out.stderr, /^deploy: gh api milestones\/\d+: HTTP 502: bad gateway\n$/);
  }
});

test("parent-card exits 2 with backlink's line and no gh call for no plan file, a second positional, any -- argument, a plan file not named plan-<slug>.md and a plan that parsePlanFile rejects", { skip }, () => {
  const repo = cardScratch();
  const stub = newStub(cardWorld());
  const run = (sub, args) => stub.run(process.execPath, [SCRIPT, sub, ...args], { cwd: repo.dir });
  const wrong = path.join(repo.dir, ".milestone-feeder", "notes.md");
  fs.copyFileSync(path.join(repo.dir, repo.planPath), wrong);
  const rejected = path.join(repo.dir, ".milestone-feeder", "plan-bad.md");
  fs.writeFileSync(rejected, "not a plan\n");
  for (const args of [[], ["--force"], [repo.planPath, "--force"], [".milestone-feeder/notes.md"]]) {
    const out = run("parent-card", args);
    const same = run("backlink", args);
    assert.equal(out.status, 2, `${args}: ${out.stdout}${out.stderr}`);
    assert.equal(out.stdout, "");
    assert.equal(out.stderr, same.stderr, args.join(" "));
    assert.equal(stderrLines(out).length, 1, out.stderr);
  }
  const second = run("parent-card", [repo.planPath, CARD]);
  assert.equal(second.status, 2, second.stdout + second.stderr);
  assert.equal(second.stderr, run("backlink", [repo.planPath, CARD, "extra"]).stderr);
  const bad = run("parent-card", [".milestone-feeder/plan-bad.md"]);
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.equal(bad.stderr, run("parent", [".milestone-feeder/plan-bad.md"]).stderr);
  assert.ok(bad.stderr.startsWith("plan-file: "), bad.stderr);
  assert.deepEqual(stub.argv().filter((a) => a[0] === "api" && a[1].includes("milestones/")), []);
});

test("USAGE lists deploy.js parent-card <plan file>", { skip }, () => {
  const out = newStub([]).run(process.execPath, [SCRIPT], { cwd: temp("usage-") });
  assert.equal(out.status, 2);
  assert.ok(out.stderr.includes("deploy.js parent-card <plan file>"), out.stderr);
});

test("the deploy scripts require only node: modules and files of the plugin", () => {
  const required = [...SOURCE.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(required.length > 10);
  for (const name of required) assert.ok(name.startsWith("node:") || name.startsWith("."), name);
});
