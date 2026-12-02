"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { parsePlan, renderPlan } = require("../scripts/plan-file.js");
const { QUERY, rewriteTags, findTags } = require("../scripts/deploy.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const SOURCE = fs.readFileSync(SCRIPT, "utf8");
const LABELS = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "contracts", "labels.json"), "utf8"),
);
const temp = tempPool();
const newStub = stubPool();
const API = "repos/{owner}/{repo}/";
const TITLE = "v1 - Test milestone";
const BACKLINK = "<!-- trello: https://trello.com/c/abc123 -->";

const pages = (items) => JSON.stringify([items]);
const write = (p, method) => ["api", API + p, "--method", method, "--input", "-"];
const isWrite = (argv) => argv.includes("--method") || argv[0] === "label";
const writesOf = (stub) => stub.argv().filter(isWrite);
const bodyOf = (call) => JSON.parse(call.stdin);
const callsTo = (stub, p, method) =>
  stub.calls().filter((c) => JSON.stringify(c.argv) === JSON.stringify(write(p, method)));

function planText(rows, over = {}) {
  return renderPlan({
    goal: "Test goal",
    milestoneTitle: TITLE,
    versionProvenance: "explicit",
    sourceBrief: "inline",
    originalBrief: "Brief.\n",
    waves: `- Wave 1: ${rows.map((r) => r.tag).join(", ")}\n`,
    issues: rows.map((r) => ({ labels: ["logic"], marker: "", ...r })),
    grounding: "- Degradations: none\n",
    needsHumanInput: "none\n",
    ...over,
  });
}

// A scratch consumer repo: a driver.json, a plan file and, when given, a deploy record.
function scratch(rows, { record, name = "plan-test.md", over, driver = true } = {}) {
  const dir = temp("deploy-");
  fs.mkdirSync(path.join(dir, ".milestone-feeder"));
  fs.mkdirSync(path.join(dir, ".milestone-config"));
  if (driver)
    fs.writeFileSync(
      path.join(dir, ".milestone-config", "driver.json"),
      JSON.stringify({ integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"] }),
    );
  const text = planText(rows, over);
  fs.writeFileSync(path.join(dir, ".milestone-feeder", name), text);
  if (record) fs.writeFileSync(path.join(dir, ".milestone-feeder", "deploy-test.json"), JSON.stringify(record));
  return { dir, planPath: `.milestone-feeder/${name}`, plan: parsePlan(text) };
}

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
    const at = `${API}issues/${i.number}`;
    const graphql = ["api", "graphql", "-f", `query=${QUERY}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${i.number}`];
    rows.push(
      (w.graphqlFail ?? []).includes(i.number)
        ? { match: graphql, status: 1, stderr: "HTTP 500: graphql failed\n" }
        : {
            match: graphql,
            stdout: JSON.stringify({ data: { repository: { issue: { title: i.title, body: i.body ?? "", lastEditedAt: null, editor: null } } } }),
          },
    );
    rows.push({ match: ["api", `${at}/comments?per_page=100`, "--paginate", "--slurp"], stdout: "[[]]" });
    rows.push({ match: ["api", `${at}/events?per_page=100`, "--paginate", "--slurp"], stdout: "[[]]" });
  }
  for (const [login, permission] of Object.entries(perms))
    rows.push({ match: ["api", `${API}collaborators/${login}/permission`], stdout: JSON.stringify({ permission }) });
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
  for (const i of all)
    rows.push({
      match: ["api", `${API}issues/${i.number}`],
      stdout: JSON.stringify({ number: i.number, state: i.state ?? "open", title: i.title, user: { login: i.author ?? "ken" }, created_at: "2026-01-01T00:00:00Z" }),
    });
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
    issues: { "#A": { number: 11, body: "Needs #12 and `#A`.\n" }, "#B": { number: 12, body: "After #11.\n" } },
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
      repo.plan.issues.slice(0, 3).map((r, i) => [r.tag, { number: 11 + i, body: r.body }]),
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
  assert.deepEqual(recordOf(repo).issues["#A"], { number: 21, body: null });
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
  ["#AB #A_ #A1 #Ax", "#AB #A_ #A1 #Ax"],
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
  assert.deepEqual(recordOf(descRepo).issues["#B"], { number: 12, body: "After #11.\n" });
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
    "#A": { number: 41, body: "recorded A\n" },
    "#B": { number: 42, body: "See #41.\n" },
    "#C": { number: 43, body: "Plain.\n" },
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
