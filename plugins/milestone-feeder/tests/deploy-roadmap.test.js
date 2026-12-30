"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { fold } = require("../../../tests/helpers/skill-lines.js");
const { parseManifest, renderManifest, normalize } = require("../scripts/roadmap.js");
const { rewriteTags } = require("../scripts/deploy.js");
const {
  API, pages, write, isWrite, writesOf, bodyOf, callsTo, planText: worldPlanText, factsRows, permissionRows,
} = require("./helpers/deploy-world.js");
const epic = require("../contracts/md-epic-order.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const ROADMAP = path.join(__dirname, "..", "scripts", "roadmap.js");
const temp = tempPool();
const newStub = stubPool();
const INTRO = "Roadmap of the thing, built in the order shown.";
const PARENT_TITLE = "Build the thing";
const MANIFEST = ".milestone-feeder/roadmap-test.md";

const linksOf = (stub) => stub.argv().filter((a) => a.includes("--method") && /\/sub_issues$/.test(a[1]));
const SUB = (parent, child) => ["api", `${API}issues/${parent}/sub_issues`, "--method", "POST", "-F", `sub_issue_id=${1000 + child}`];
const expectedBody = (numbers, intro = INTRO) => `${intro}\n\n${epic.render(numbers)}`;

// Plan i holds `count` rows numbered i*100 + k, and its milestone is 10 + i.
function plan(i, count = 2, over = {}) {
  const tags = Array.from({ length: count }, (_, k) => `#T${k + 1}`);
  return {
    slug: String.fromCharCode(96 + i),
    title: `v${i} - Milestone ${i}`,
    milestone: 10 + i,
    waves: `- Wave 1: ${tags.join(", ")}\n`,
    rows: tags.map((tag, k) => ({ tag, title: `Issue ${i}.${k + 1}`, number: i * 100 + k + 1, body: "Body, see #123.\n" })),
    ...over,
  };
}

const planText = (p) =>
  worldPlanText(
    p.rows.map((r) => ({ ...r, body: r.marker === "parked" ? "" : r.body })),
    { milestoneTitle: p.title, waves: p.waves, adoption: p.adoption },
  );

function manifestText(plans, over = {}) {
  return renderManifest(
    normalize({
      slug: "test",
      source: "inline",
      brief: "Brief.\n",
      parentTitle: PARENT_TITLE,
      parentIntro: INTRO,
      milestones: plans.map((p, i) => ({
        name: `Part ${i + 1}`,
        title: p.title,
        position: i + 1,
        briefSlice: `Slice ${i + 1}`,
        planFile: p.planFile ?? `.milestone-feeder/plan-${p.slug}.md`,
        rationale: "unchanged",
      })),
      ...over,
    }),
  );
}

// A scratch consumer repo with the plan files, the manifest and a record for each plan marked deployed.
function scratch(plans, { manifest = {}, text } = {}) {
  const dir = temp("deploy-roadmap-");
  fs.mkdirSync(path.join(dir, ".milestone-feeder"));
  fs.mkdirSync(path.join(dir, ".milestone-config"));
  fs.writeFileSync(
    path.join(dir, ".milestone-config", "driver.json"),
    JSON.stringify({ integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"] }),
  );
  for (const p of plans) {
    fs.writeFileSync(path.join(dir, ".milestone-feeder", `plan-${p.slug}.md`), planText(p));
    if (p.deployed)
      fs.writeFileSync(
        path.join(dir, ".milestone-feeder", `deploy-${p.slug}.json`),
        JSON.stringify({
          milestone: p.milestone,
          clean: true,
          issues: Object.fromEntries(p.rows.filter((r) => p.carry || r.marker !== "parked").map((r) => [r.tag, { number: r.number, body: r.body }])),
        }),
      );
  }
  fs.writeFileSync(path.join(dir, MANIFEST), text ?? manifestText(plans, manifest));
  return { dir, plans };
}

const manifestOf = (repo) => parseManifest(fs.readFileSync(path.join(repo.dir, MANIFEST), "utf8"), MANIFEST);
const manifestBytes = (repo) => fs.readFileSync(path.join(repo.dir, MANIFEST), "utf8");

const issueJson = (i) => ({
  number: i.number,
  id: 1000 + i.number,
  state: i.state ?? "open",
  title: i.title,
  user: { login: i.author ?? "ken" },
  created_at: "2026-01-01T00:00:00Z",
});

// One gh stub table for a described world: plans (deployed or fresh), md-epic parents, links and failures. An unlisted call is exit 99.
function world(w) {
  const rows = [];
  const plans = w.plans;
  const parents = w.parents ?? [];
  const parentCreate = w.parentCreate ?? 900;
  const children = plans.flatMap((p) => p.rows.filter((r) => r.marker !== "parked"));
  const facts = (i, body, events = []) => rows.push(...factsRows(i, { body, events }));
  rows.push({
    match: ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"],
    stdout: pages(
      plans
        .filter((p) => p.deployed || p.existing)
        .map((p) => ({
          number: p.milestone,
          title: p.title,
          state: "open",
          description: p.deployed ? rewriteTags(p.waves, new Map(p.rows.map((r) => [r.tag, r.number]))) : p.waves,
        })),
    ),
  });
  for (const p of plans.filter((x) => x.deployed)) {
    rows.push({
      match: ["api", `${API}issues?milestone=${p.milestone}&state=all&per_page=100`, "--paginate", "--slurp"],
      stdout: pages(p.rows.filter((r) => r.marker !== "parked").map(issueJson)),
    });
    rows.push({
      match: ["api", `${API}milestones/${p.milestone}`],
      stdout: JSON.stringify({ number: p.milestone, open_issues: p.rows.filter((r) => r.marker !== "parked").length, closed_issues: 0 }),
    });
    for (const r of p.rows.filter((x) => x.marker !== "parked")) facts(r, r.body);
  }
  rows.push(...permissionRows({ ken: "write", stranger: "none" }));
  for (const p of plans.filter((x) => !x.deployed)) {
    rows.push({ match: write("milestones", "POST"), once: true, stdout: JSON.stringify({ number: p.milestone }) });
    rows.push({ match: write(`milestones/${p.milestone}`, "PATCH"), stdout: "{}" });
  }
  for (const p of plans.filter((x) => !x.deployed))
    for (const r of p.rows.filter((x) => x.marker !== "parked"))
      rows.push({
        match: write("issues", "POST"),
        once: true,
        ...(r.failCreate ? { status: 1, stderr: "HTTP 500: create refused\n" } : { stdout: JSON.stringify({ number: r.number, id: 1000 + r.number }) }),
      });
  rows.push({
    match: write("issues", "POST"),
    once: true,
    ...(w.parentCreateFail ? { status: 1, stderr: "HTTP 422: parent refused\n" } : { stdout: JSON.stringify({ number: parentCreate }) }),
  });
  rows.push({ match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"], stdout: pages((w.labels ?? []).map((name) => ({ name }))) });
  rows.push({ match: ["label", "create"], stdout: "" });
  rows.push({ match: ["api", `${API}issues?labels=md-epic&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages(parents.map(issueJson)) });
  for (const p of parents) {
    rows.push({ match: ["api", `${API}issues/${p.number}`], stdout: JSON.stringify(issueJson(p)) });
    facts(p, p.body ?? "", p.events);
    rows.push({ match: ["api", `${API}issues/${p.number}/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages((p.subs ?? []).map((number) => ({ number }))) });
    rows.push({ match: write(`issues/${p.number}`, "PATCH"), stdout: "{}" });
  }
  rows.push({ match: ["api", `${API}issues/${parentCreate}/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages([]) });
  for (const c of children) {
    rows.push({ match: ["api", `${API}issues/${c.number}`], stdout: JSON.stringify(issueJson(c)) });
    const other = (w.parentOf ?? {})[c.number];
    rows.push(
      other !== undefined
        ? { match: ["api", `${API}issues/${c.number}/parent`], stdout: JSON.stringify({ number: other }) }
        : (w.parentFail ?? []).includes(c.number)
          ? { match: ["api", `${API}issues/${c.number}/parent`], status: 1, stderr: "HTTP 500: server error\n" }
          : { match: ["api", `${API}issues/${c.number}/parent`], status: 1, stderr: "gh: Not Found (HTTP 404)\n" },
    );
    for (const parent of [...parents.map((p) => p.number), parentCreate])
      rows.push(
        (w.linkFail ?? []).includes(c.number)
          ? { match: SUB(parent, c.number), status: 1, stderr: "HTTP 422: link refused\n" }
          : { match: SUB(parent, c.number), stdout: "{}" },
      );
  }
  return rows;
}

const deploy = (repo, stub, file = MANIFEST, extra = []) =>
  stub.run(process.execPath, [SCRIPT, "deploy", file, ...extra], { cwd: repo.dir });
const pending = (repo) => spawnSync(process.execPath, [SCRIPT, "pending"], { cwd: repo.dir, encoding: "utf8" });
const lines = (text) => text.split("\n").filter(Boolean);
const planPath = (p) => `.milestone-feeder/plan-${p.slug}.md`;

const parentWorld = (plans, over = {}) => ({
  plans,
  parents: [{ number: 900, title: PARENT_TITLE, body: expectedBody(plans.map((p) => p.milestone)), subs: plans.flatMap((p) => p.rows.map((r) => r.number)) }],
  ...over,
});

// ---- argument and manifest checks (every platform)

test("--adopt-milestone with a manifest exits 2 before any read, because the flag names one milestone", () => {
  const repo = scratch([plan(1)]);
  const stub = newStub([]);
  const out = deploy(repo, stub, MANIFEST, ["--adopt-milestone", "5"]);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(lines(out.stderr).length, 1);
  assert.match(out.stderr, /--adopt-milestone/);
  assert.deepEqual(stub.calls(), []);
});

test("a manifest that roadmap.js parse rejects is listed by pending, and deploy exits 2 printing what parse printed with no gh call", () => {
  const repo = scratch([plan(1)], { text: "# not a manifest\n" });
  assert.ok(lines(pending(repo).stdout).map(fold).includes(MANIFEST));
  const stub = newStub([]);
  const out = deploy(repo, stub);
  const parsed = spawnSync(process.execPath, [ROADMAP, "parse", path.join(repo.dir, MANIFEST)], { encoding: "utf8" });
  assert.equal(parsed.status, 2);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stderr, parsed.stderr);
  assert.deepEqual(stub.calls(), []);
});

test("a manifest with no Parent title or no Parent intro exits 2 with one line naming the key and writes nothing", () => {
  for (const [over, key] of [
    [{ parentTitle: undefined, parentIntro: INTRO }, "Parent title:"],
    [{ parentTitle: PARENT_TITLE, parentIntro: undefined }, "Parent intro:"],
  ]) {
    const repo = scratch([plan(1)], { manifest: over });
    const before = manifestBytes(repo);
    const stub = newStub([]);
    const out = deploy(repo, stub);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.equal(lines(out.stderr).length, 1, out.stderr);
    assert.ok(out.stderr.includes(key), out.stderr);
    assert.deepEqual(stub.calls(), []);
    assert.equal(manifestBytes(repo), before);
  }
});

test("a Parent intro that hides the md-epic-order block exits 2 with one line naming Parent intro: before any GitHub write", () => {
  for (const intro of ["```", "<!--", "~~~ sh"]) {
    const repo = scratch([plan(1)], { manifest: { parentIntro: intro } });
    const stub = newStub([]);
    const out = deploy(repo, stub);
    assert.equal(out.status, 2, `${intro}: ${out.stdout}${out.stderr}`);
    assert.equal(lines(out.stderr).length, 1, out.stderr);
    assert.ok(out.stderr.includes("Parent intro:"), out.stderr);
    assert.deepEqual(stub.calls(), [], intro);
  }
});

test("an entry with no plan file stops the run before the parent with one line naming its position and exits 4", () => {
  const plans = [plan(1), plan(2, 2, { planFile: "pending" })];
  const repo = scratch(plans);
  const stub = newStub([]);
  const out = deploy(repo, stub);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.equal(lines(out.stderr).length, 1, out.stderr);
  assert.match(out.stderr, /build-order position 2 has no plan file/);
  assert.deepEqual(stub.calls(), []);

  const gone = scratch([plan(1), plan(2, 2, { planFile: ".milestone-feeder/plan-z.md" })]);
  const out2 = deploy(gone, newStub([]));
  assert.equal(out2.status, 4, out2.stdout + out2.stderr);
  assert.match(out2.stderr, /build-order position 2 has no plan file/);
});

// ---- the deploy

test("a fresh deploy of two milestones creates the parent with the label md-epic, the intro and the ordered block, links the children first-of-each first and writes the receipt", { skip }, () => {
  const plans = [plan(1), plan(2)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(
    fold(out.stdout),
    [
      "milestone\t1\t.milestone-feeder/plan-a.md",
      "#T1\t101\tcreated",
      "#T2\t102\tcreated",
      "milestone\t2\t.milestone-feeder/plan-b.md",
      "#T1\t201\tcreated",
      "#T2\t202\tcreated",
      "parent\t900\tcreated",
      "clean",
      "",
    ].join("\n"),
  );
  const created = callsTo(stub, "issues", "POST").map(bodyOf);
  const parent = created.at(-1);
  assert.deepEqual(parent, { title: PARENT_TITLE, body: expectedBody([11, 12]), labels: ["md-epic"] });
  assert.ok(!("milestone" in parent));
  assert.ok(parent.body.includes("number: 11\nnumber: 12\n"));
  assert.ok(!parent.body.includes("#11"));
  assert.deepEqual(stub.argv().filter((a) => a[0] === "label"), [["label", "create", "md-epic", "--color", "FBCA04", "--description", "Parent/epic grouping issue"]]);
  stub.assertNoForce();
  assert.deepEqual(linksOf(stub), [SUB(900, 101), SUB(900, 201), SUB(900, 102), SUB(900, 202)]);
  assert.ok(!stub.argv().some((a) => a.join(" ").includes("123")), "a #123 in prose makes no call");
  assert.equal(manifestOf(repo).parentIssue, 900);
  assert.equal(manifestOf(repo).parentTitle, PARENT_TITLE);
});

test("four milestones of 40 issues link the first issue of every milestone, 100 links in all, and print 60 left out", { skip, timeout: 600000 }, () => {
  const plans = [1, 2, 3, 4].map((i) => plan(i, 40));
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const links = linksOf(stub);
  assert.equal(links.length, 100);
  assert.deepEqual(links.slice(0, 4), [SUB(900, 101), SUB(900, 201), SUB(900, 301), SUB(900, 401)]);
  assert.ok(lines(out.stdout).includes("60 left out"), out.stdout);
  assert.deepEqual(lines(out.stdout).slice(-3), ["60 left out", "parent\t900\tcreated", "clean"]);
});

test("a second run makes zero GitHub writes and zero manifest writes", { skip }, () => {
  const plans = [plan(1, 2, { deployed: true }), plan(2, 2, { deployed: true })];
  const repo = scratch(plans, { manifest: { parentIssue: 900 } });
  const before = manifestBytes(repo);
  const stub = newStub(world(parentWorld(plans)));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(writesOf(stub), []);
  assert.equal(manifestBytes(repo), before);
  assert.ok(out.stdout.endsWith("parent\t900\tmatched\nclean\n"), out.stdout);
  assert.ok(!out.stdout.includes("left out"));
});

test("a run killed at milestone 3 resumes: milestones 1 and 2 write nothing and milestone 3 deploys from its record and the parent follows", { skip }, () => {
  const plans = [plan(1, 2, { deployed: true }), plan(2, 2, { deployed: true }), plan(3)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const writes = writesOf(stub).map((a) => a.join(" "));
  assert.ok(!writes.some((w) => /milestones\/1[12]/.test(w)));
  assert.equal(callsTo(stub, "milestones", "POST").length, 1);
  assert.equal(callsTo(stub, "issues", "POST").length, 3, "two issues of milestone 3 and the parent");
  assert.deepEqual(bodyOf(callsTo(stub, "issues", "POST").at(-1)).body, expectedBody([11, 12, 13]));
  assert.equal(manifestOf(repo).parentIssue, 900);
});

test("a parked row's carried record entry is no child: only the unparked issue is linked", { skip }, () => {
  const plans = [
    plan(1, 2, {
      deployed: true,
      carry: true,
      waves: "- Wave 1: #T1\n",
      rows: [
        { tag: "#T1", title: "Issue 1.1", number: 101, body: "Body.\n" },
        { tag: "#T2", title: "Issue 1.2", marker: "parked", number: 102, body: "" },
      ],
    }),
  ];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(linksOf(stub), [SUB(900, 101)]);
  assert.equal(manifestOf(repo).parentIssue, 900);
});

test("a milestone whose record lists no issues still gets the parent body and block, makes no link and prints no left-out line", { skip }, () => {
  const plans = [plan(1, 1, { rows: [{ tag: "#T1", title: "Parked thing", marker: "parked", number: 101, body: "" }] })];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(linksOf(stub), []);
  assert.ok(!out.stdout.includes("left out"));
  assert.equal(bodyOf(callsTo(stub, "issues", "POST").at(-1)).body, expectedBody([11]));
  assert.ok(out.stdout.includes("#T1\t\tparked\n"), out.stdout);
});

test("the first milestone deploy that fails stops the run with its output and position, deploys no later milestone and leaves the parent untouched", { skip }, () => {
  const rows2 = plan(2).rows.map((r, k) => (k === 0 ? { ...r, failCreate: true } : r));
  const plans = [plan(1), plan(2, 2, { rows: rows2 }), plan(3)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /build-order position 2: .*HTTP 500: create refused/);
  assert.ok(out.stdout.includes("milestone\t1\t"));
  assert.ok(!out.stdout.includes("milestone\t2\t"));
  assert.equal(callsTo(stub, "milestones", "POST").length, 2, "milestone 3 is never created");
  assert.ok(!stub.argv().some((a) => a[1] && a[1].includes("labels=md-epic")), "the parent is not read");
  assert.equal(manifestOf(repo).parentIssue, undefined);
});

test("a milestone deploy that exits 3 stops the run with a line naming deploy.js deploy <plan file> --adopt-milestone <number> and exits 3", { skip }, () => {
  const plans = [plan(1), plan(2, 2, { existing: true })];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.equal(
    lines(out.stderr).map(fold).join("\n"),
    "deploy: build-order position 2: milestone #12 (open) has the plan's exact title. Run first: deploy.js deploy .milestone-feeder/plan-b.md --adopt-milestone 12",
  );
  assert.equal(callsTo(stub, "milestones", "POST").length, 1);
  assert.ok(!stub.argv().some((a) => a[1] && a[1].includes("labels=md-epic")));
});

test("a deploy of a plan file runs the single-plan deploy with no parent pass", { skip }, () => {
  const plans = [plan(1)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans }));
  const out = deploy(repo, stub, planPath(plans[0]));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "#T1\t101\tcreated\n#T2\t102\tcreated\nclean\n");
  assert.ok(!stub.argv().some((a) => (a[1] || "").includes("md-epic") || a[0] === "label"));
  assert.equal(callsTo(stub, "issues", "POST").length, 2);
});

// ---- the parent

test("a manifest from 1.2.2, with a receipt and no deploy records, adopts the parent by its receipt and creates no second parent", { skip }, () => {
  const plans = [plan(1), plan(2)];
  const repo = scratch(plans, { manifest: { parentIssue: 900 } });
  const stub = newStub(world({ plans, parents: [{ number: 900, title: "An old title", body: "old text\n", subs: [] }] }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  const created = callsTo(stub, "issues", "POST").map(bodyOf);
  assert.ok(!created.some((c) => c.labels && c.labels.includes("md-epic")), "no parent is created");
  assert.deepEqual(bodyOf(callsTo(stub, "issues/900", "PATCH")[0]), { body: expectedBody([11, 12]) });
  assert.equal(linksOf(stub).length, 4);
  assert.ok(out.stdout.endsWith("parent\t900\tmatched\nclean\n"), out.stdout);
});

test("a parent with an outside author or a rename by an account without write access is ignored, by receipt and by title, and a parent is created instead", { skip }, () => {
  const plans = [plan(1)];
  const outsider = { number: 900, title: PARENT_TITLE, author: "stranger", body: "x\n", subs: [] };
  const renamed = { number: 900, title: PARENT_TITLE, body: "x\n", subs: [], events: [{ event: "renamed", actor: { login: "stranger" }, created_at: "2026-01-03T00:00:00Z" }] };
  for (const [parent, receipt] of [[outsider, undefined], [outsider, 900], [renamed, undefined], [renamed, 900]]) {
    const repo = scratch(plans, { manifest: receipt === undefined ? {} : { parentIssue: receipt } });
    const stub = newStub(world({ plans, parents: [parent], parentCreate: 901 }));
    const out = deploy(repo, stub);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.ok(out.stdout.endsWith("parent\t901\tcreated\nclean\n"), out.stdout);
    assert.equal(callsTo(stub, "issues/900", "PATCH").length, 0);
    assert.equal(manifestOf(repo).parentIssue, 901);
  }
});

test("a closed parent, found by receipt or by title, is listed, never reopened or recreated, gets no write and the run exits 4", { skip }, () => {
  const plans = [plan(1, 2, { deployed: true })];
  for (const receipt of [900, undefined]) {
    const repo = scratch(plans, { manifest: receipt === undefined ? {} : { parentIssue: receipt } });
    const stub = newStub(world({ plans, parents: [{ number: 900, title: PARENT_TITLE, state: "closed", body: "x\n", subs: [] }] }));
    const out = deploy(repo, stub);
    assert.equal(out.status, 4, out.stdout + out.stderr);
    assert.ok(out.stdout.includes("parent\t900\tclosed\n"), out.stdout);
    assert.ok(!out.stdout.includes("clean"));
    assert.deepEqual(writesOf(stub), []);
    assert.equal(manifestOf(repo).parentIssue, receipt);
  }
});

test("several parents with the title match the lowest-numbered open one, else the lowest-numbered closed one", { skip }, () => {
  const plans = [plan(1, 2, { deployed: true })];
  const body = expectedBody([11]);
  const at = (number, state) => ({ number, title: PARENT_TITLE, state, body, subs: [101, 102] });
  const open = scratch(plans);
  const out = deploy(open, newStub(world({ plans, parents: [at(905, "open"), at(903, "open"), at(902, "closed"), at(904, "open")] })));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.endsWith("parent\t903\tmatched\nclean\n"), out.stdout);
  assert.equal(manifestOf(open).parentIssue, 903);
  const closed = scratch(plans);
  const out2 = deploy(closed, newStub(world({ plans, parents: [at(907, "closed"), at(906, "closed")] })));
  assert.equal(out2.status, 4, out2.stdout + out2.stderr);
  assert.ok(out2.stdout.includes("parent\t906\tclosed\n"), out2.stdout);
});

test("a missing md-epic label is created before the parent, from its labels.json entry, and an existing one is not created again", { skip }, () => {
  const plans = [plan(1)];
  const have = newStub(world({ plans, labels: ["md-epic"] }));
  const out = deploy(scratch(plans), have);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(have.argv().filter((a) => a[0] === "label"), []);
  const lack = newStub(world({ plans, labels: [] }));
  const out2 = deploy(scratch(plans), lack);
  assert.equal(out2.status, 0, out2.stdout + out2.stderr);
  const argv = lack.argv();
  const label = argv.findIndex((a) => a[0] === "label");
  const create = argv.findLastIndex((a) => JSON.stringify(a) === JSON.stringify(write("issues", "POST")));
  assert.ok(label >= 0 && label < create);
  lack.assertNoForce();
});

// ---- links

test("a child that already has another parent is reported with both numbers and is not relinked", { skip }, () => {
  const plans = [plan(1), plan(2)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans, parentOf: { 101: 777 } }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stderr, /#101 already has parent #777.*parent #900/);
  assert.deepEqual(linksOf(stub), [SUB(900, 201), SUB(900, 102), SUB(900, 202)]);
  assert.ok(!stub.argv().some((a) => a.includes("--replace-parent") || a.join(" ").includes("replace_parent")));
});

test("a child already linked to this parent is skipped with no read and counts toward the 100", { skip }, () => {
  const plans = [plan(1, 2, { deployed: true }), plan(2, 2, { deployed: true })];
  const foreign = Array.from({ length: 97 }, (_, k) => 5000 + k);
  const repo = scratch(plans, { manifest: { parentIssue: 900 } });
  const stub = newStub(world(parentWorld(plans, { parents: [{ number: 900, title: PARENT_TITLE, body: expectedBody([11, 12]), subs: [...foreign, 101, 201] }] })));
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(linksOf(stub), [SUB(900, 102)]);
  assert.ok(lines(out.stdout).includes("1 left out"), out.stdout);
  assert.ok(!stub.argv().some((a) => /issues\/(101|201)\/parent/.test(a[1] || "")));
});

test("a failed link stops the run with gh's error and the issue number, exits 4 and writes no receipt; a failed parent create does the same", { skip }, () => {
  const plans = [plan(1), plan(2)];
  const repo = scratch(plans);
  const out = deploy(repo, newStub(world({ plans, linkFail: [201] })));
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#201.*HTTP 422: link refused/);
  assert.equal(manifestOf(repo).parentIssue, undefined);

  const repo2 = scratch(plans);
  const out2 = deploy(repo2, newStub(world({ plans, parentCreateFail: true })));
  assert.equal(out2.status, 4, out2.stdout + out2.stderr);
  assert.match(out2.stderr, /parent create.*HTTP 422: parent refused/);
  assert.equal(manifestOf(repo2).parentIssue, undefined);
});

test("a failed read of a child's parent other than 404 stops the run with exit 4 and does not read as no parent", { skip }, () => {
  const plans = [plan(1)];
  const repo = scratch(plans);
  const stub = newStub(world({ plans, parentFail: [101] }));
  const out = deploy(repo, stub);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /issues\/101\/parent.*HTTP 500.*#101/);
  assert.deepEqual(linksOf(stub), []);
  assert.equal(manifestOf(repo).parentIssue, undefined);
});

// ---- pending

const record = (p) => ({ milestone: p.milestone, clean: true, issues: Object.fromEntries(p.rows.map((r) => [r.tag, { number: r.number, body: r.body }])) });

test("pending prints an undeployed manifest as one path and no plan file the manifest names", () => {
  const plans = [plan(1), plan(2)];
  const repo = scratch(plans);
  fs.writeFileSync(path.join(repo.dir, ".milestone-feeder", "plan-solo.md"), planText({ ...plan(3), slug: "solo" }));
  assert.deepEqual(lines(pending(repo).stdout).map(fold), [MANIFEST, ".milestone-feeder/plan-solo.md"].sort());
});

test("pending lists a manifest with a receipt when a plan file it names is undeployed, and not when the receipt and every record are complete", () => {
  const plans = [plan(1), plan(2)];
  const partial = scratch(plans, { manifest: { parentIssue: 900 } });
  fs.writeFileSync(path.join(partial.dir, ".milestone-feeder", "deploy-a.json"), JSON.stringify(record(plans[0])));
  assert.deepEqual(lines(pending(partial).stdout).map(fold), [MANIFEST]);

  const done = scratch(plans, { manifest: { parentIssue: 900 } });
  for (const p of plans) fs.writeFileSync(path.join(done.dir, ".milestone-feeder", `deploy-${p.slug}.json`), JSON.stringify(record(p)));
  assert.deepEqual(lines(pending(done).stdout), []);

  const unreceipted = scratch(plans);
  for (const p of plans) fs.writeFileSync(path.join(unreceipted.dir, ".milestone-feeder", `deploy-${p.slug}.json`), JSON.stringify(record(p)));
  assert.deepEqual(lines(pending(unreceipted).stdout).map(fold), [MANIFEST], "full records and no receipt is a run killed before the parent");
});

const ADOPTION = { milestoneNumber: 12, outside: [], rows: [], unheld: [] };

test("a manifest that names a plan file with an adoption section exits 2 before the first milestone is deployed", () => {
  const repo = scratch([plan(1), plan(2, 2, { adoption: ADOPTION })]);
  const stub = newStub([]);
  const out = deploy(repo, stub);
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
  assert.equal(out.stderr, "deploy: .milestone-feeder/plan-b.md adopts existing issues, so run /milestone-feeder:adopt\n");
  assert.deepEqual(stub.calls(), []);
  assert.equal(fs.existsSync(path.join(repo.dir, ".milestone-feeder", "deploy-a.json")), false);
});

test("pending lists no manifest that names a plan file with an adoption section, and none of its plan files", () => {
  for (const plans of [[plan(1, 2, { adoption: ADOPTION }), plan(2)], [plan(1), plan(2, 2, { adoption: ADOPTION })]]) {
    const out = pending(scratch(plans));
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, "");
  }
});

test("pending lists no manifest whose name create refuses", () => {
  const repo = scratch([plan(1, 2, { deployed: true })], { manifest: { parentIssue: 900 } });
  const dir = path.join(repo.dir, ".milestone-feeder");
  for (const name of ["roadmap-My Plan.md", "roadmap-a_b.md", "roadmap--a.md"]) fs.writeFileSync(path.join(dir, name), "not a manifest\n");
  assert.deepEqual(lines(pending(repo).stdout), []);
});

test("a manifest whose receipt names a deleted issue creates a new parent", { skip }, () => {
  const plans = [plan(1)];
  const repo = scratch(plans, { manifest: { parentIssue: 900 } });
  const rows = [
    ...world({ plans, parentCreate: 901 }),
    { match: ["api", `${API}issues/900`], status: 1, stderr: "gh: Not Found (HTTP 404)\n" },
  ];
  const stub = newStub(rows);
  const out = deploy(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.endsWith("parent\t901\tcreated\nclean\n"), out.stdout);
  assert.equal(manifestOf(repo).parentIssue, 901);
});

test("pending lists a manifest whose entry has no plan file yet", () => {
  const repo = scratch([plan(1), plan(2, 2, { planFile: "pending" })], { manifest: { parentIssue: 900 } });
  const listed = lines(pending(repo).stdout).map(fold);
  assert.ok(listed.includes(MANIFEST));
  assert.ok(!listed.includes(".milestone-feeder/plan-a.md"), "a plan file the manifest names is not listed");
});

test("an entry whose deploy throws something other than a DeployError is a DeployError with exit 4 and the position prefix", () => {
  const { deployEntry } = require(SCRIPT);
  assert.throws(
    () => deployEntry({ position: 3, planFile: 42 }, {}),
    (err) => err.name === "DeployError" && err.code === 4 && err.message.startsWith("deploy: build-order position 3: "),
  );
});
