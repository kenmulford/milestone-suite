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
const { labelDigest } = require("../scripts/adoption.js");
const { rewriteTags } = require("../scripts/deploy.js");
const {
  API, sha, pages, write, isWrite, writesOf, bodyOf, callsTo, planText: worldPlanText, factsRows, permissionRows,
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

// ---- an adopted milestone split into an epic

const RED = "🔴";
const ORIGINAL = "Original text of this issue. The issue body replaces it.";
const redLines = (text) => lines(text).filter((l) => l.startsWith(RED));

// An issue of the adopted milestone #11.
const old = (number, over = {}) => ({
  number,
  title: `Title ${number}`,
  body: `Old ${number}.\n`,
  labels: [],
  comments: [],
  state: "open",
  author: "ken",
  milestone: 11,
  ...over,
});

const kept = (tag, action, number, extra = {}) => ({
  tag,
  number,
  action,
  of: null,
  title: old(number).title,
  add: [],
  remove: [],
  digests: { title: sha(old(number).title), body: sha(old(number).body), labels: labelDigest([]) },
  questions: [],
  ...extra,
});
const added = (tag) => ({ tag, number: null, action: "new", of: null, title: null, add: [], remove: [], digests: null, questions: [] });
const same = (tag, number, extra = {}) => ({ tag, title: old(number).title, body: old(number).body, ...extra });

const splitPlan = (slug, position, waves, rows, entries, over = {}) => ({
  slug,
  title: `v${position} - Milestone ${position}`,
  milestone: 10 + position,
  waves,
  rows,
  adoption: { milestoneNumber: 11, outside: [], unheld: [], rows: entries },
  ...over,
});

const planA = (over = {}) =>
  splitPlan(
    "a",
    1,
    "- Wave 1: #A1, #A2\n",
    [{ tag: "#A1", title: "New 101", body: "One.\n" }, same("#A2", 102)],
    [kept("#A1", "rewrite", 101), kept("#A2", "keep", 102)],
    over,
  );

// `answered` is the plan after the questions of its parked rows were answered.
const planB = ({ answered = false, ...over } = {}) => {
  const marker = answered ? "" : "parked";
  return splitPlan(
    "b",
    2,
    "- Wave 1: #B1, #B2\n- Wave 2: #B3, #B4, #B5\n",
    [
      { tag: "#B1", title: "New 201", body: "Two.\n" },
      same("#B2", 202),
      { tag: "#B3", title: "Third", body: "Builds on #B1.\n" },
      { tag: "#B4", title: "Title 203", marker, body: answered ? "Four.\n" : "" },
      same("#B5", 204, { marker, ...(answered ? {} : { body: "" }) }),
    ],
    [kept("#B1", "rewrite", 201), kept("#B2", "keep", 202), added("#B3"), kept("#B4", "rewrite", 203), kept("#B5", "keep", 204, { add: ["ui"] })],
    over,
  );
};
const splitPlans = () => [planA(), planB()];

const splitWorld = (over = {}) => ({
  milestones: [{ number: 11, title: "v1 - Milestone 1", state: "open", description: "Team notes." }],
  issues: [101, 102, 201, 202, 203, 204].map((n) => old(n, n > 200 ? { to: 12 } : {})),
  newMilestones: [12],
  creates: [301],
  parent: null,
  labels: ["md-epic", "ui"],
  ...over,
});

const restIssue = (i) => ({
  ...issueJson(i),
  labels: (i.labels ?? []).map((name) => ({ name })),
  milestone: i.milestone === null ? null : { number: i.milestone },
});

// One gh stub table for a split world. The write rows come first, because the argv of an issue read is a prefix of the argv of its PATCH. The reply to a PATCH holds `to`, else the milestone the issue is in.
function splitTable(w) {
  const rows = [];
  const fail = (stderr) => ({ status: 1, stderr: `${stderr}\n` });
  for (const number of w.newMilestones) rows.push({ match: write("milestones", "POST"), once: true, stdout: JSON.stringify({ number }) });
  for (const number of w.creates) rows.push({ match: write("issues", "POST"), once: true, stdout: JSON.stringify({ number, id: 1000 + number }) });
  rows.push({ match: write("issues", "POST"), once: true, stdout: JSON.stringify({ number: 900, id: 1900 }) });
  for (const i of w.issues) {
    rows.push({ match: write(`issues/${i.number}/comments`, "POST"), stdout: "{}" });
    rows.push({
      match: write(`issues/${i.number}`, "PATCH"),
      ...((w.patchFail ?? []).includes(i.number) ? fail("HTTP 500: refused") : { stdout: JSON.stringify({ milestone: { number: i.to ?? i.milestone } }) }),
    });
  }
  for (const number of w.creates) rows.push({ match: write(`issues/${number}`, "PATCH"), stdout: "{}" });
  for (const number of [11, 12, 13]) rows.push({ match: write(`milestones/${number}`, "PATCH"), stdout: "{}" });
  rows.push({ match: write("issues/900", "PATCH"), stdout: "{}" });
  rows.push({ match: ["label", "create"], stdout: "" });

  rows.push({ match: ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages(w.milestones) });
  for (const m of w.milestones) {
    const held = w.issues.filter((i) => i.milestone === m.number);
    rows.push({ match: ["api", `${API}issues?milestone=${m.number}&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages(held.map(restIssue)) });
    rows.push({ match: ["api", `${API}milestones/${m.number}`], stdout: JSON.stringify({ number: m.number, open_issues: held.length, closed_issues: 0 }) });
  }
  for (const i of w.issues) {
    rows.push(
      (w.readFail ?? []).includes(i.number)
        ? { match: ["api", `${API}issues/${i.number}`], ...fail("HTTP 500: read failed") }
        : { match: ["api", `${API}issues/${i.number}`], stdout: JSON.stringify(restIssue(i)) },
    );
    rows.push(...factsRows(i, { comments: i.comments.map((c) => ({ created_at: "2026-01-02T00:00:00Z", body: c.body, user: { login: "ken" } })) }));
  }
  rows.push(...permissionRows({ ken: "write", stranger: "none" }));
  rows.push({ match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"], stdout: pages(w.labels.map((name) => ({ name }))) });

  const parent = w.parent;
  rows.push({ match: ["api", `${API}issues?labels=md-epic&state=all&per_page=100`, "--paginate", "--slurp"], stdout: pages(parent ? [issueJson(parent)] : []) });
  if (parent) {
    rows.push({ match: ["api", `${API}issues/900`], stdout: JSON.stringify(issueJson(parent)) });
    rows.push(...factsRows(parent, { body: parent.body }));
  }
  rows.push({ match: ["api", `${API}issues/900/sub_issues?per_page=100`, "--paginate", "--slurp"], stdout: pages((parent?.subs ?? []).map((number) => ({ number }))) });
  for (const number of [...w.issues.map((i) => i.number), ...w.creates]) {
    const other = (w.parentOf ?? {})[number];
    rows.push(
      other === undefined
        ? { match: ["api", `${API}issues/${number}/parent`], ...fail("gh: Not Found (HTTP 404)") }
        : { match: ["api", `${API}issues/${number}/parent`], stdout: JSON.stringify({ number: other }) },
    );
    rows.push({ match: SUB(900, number), ...((w.linkFail ?? []).includes(number) ? fail("HTTP 422: link refused") : { stdout: "{}" }) });
  }
  return rows;
}

// The world as the writes of a run left it. `failed` leaves out the last call, which gh refused.
function afterRun(w, stub, { failed = false } = {}) {
  const next = structuredClone(w);
  const calls = stub.calls().filter((c) => isWrite(c.argv));
  if (failed) assert.equal(JSON.stringify(stub.calls().at(-1)), JSON.stringify(calls.at(-1)));
  for (const call of failed ? calls.slice(0, -1) : calls) {
    if (call.argv[0] === "label") {
      next.labels.push(call.argv[2]);
      continue;
    }
    const at = call.argv[1].slice(API.length);
    if (at.endsWith("/sub_issues")) {
      next.parent.subs.push(Number(call.argv.at(-1).split("=")[1]) - 1000);
      continue;
    }
    const payload = JSON.parse(call.stdin);
    if (at === "milestones") next.milestones.push({ number: next.newMilestones.shift(), state: "open", ...payload });
    else if (at.startsWith("milestones/")) next.milestones.find((m) => `milestones/${m.number}` === at).description = payload.description;
    else if (at === "issues" && payload.labels?.includes("md-epic")) next.parent = { number: 900, title: payload.title, body: payload.body, subs: [] };
    else if (at === "issues") next.issues.push(old(next.creates.shift(), { ...payload }));
    else {
      const [, number, comments] = /^issues\/(\d+)(\/comments)?$/.exec(at);
      const held = next.issues.find((i) => i.number === Number(number));
      if (comments) held.comments.push({ body: payload.body });
      else Object.assign(held ?? next.parent, payload);
    }
  }
  return next;
}

const adopt = (repo, stub, file = MANIFEST) => stub.run(process.execPath, [SCRIPT, "adopt", file], { cwd: repo.dir });
const reconcile = (repo, stub, p) => stub.run(process.execPath, [SCRIPT, "reconcile", planPath(p)], { cwd: repo.dir });
const recordOf = (repo, slug) => JSON.parse(fs.readFileSync(path.join(repo.dir, ".milestone-feeder", `deploy-${slug}.json`), "utf8"));
const rewritePlan = (repo, p) => fs.writeFileSync(path.join(repo.dir, planPath(p)), planText(p));
const sent = (stub, at, method) => callsTo(stub, at, method).map(bodyOf);
const wrote = (stub) =>
  stub
    .calls()
    .filter((c) => isWrite(c.argv))
    .map((c) => (c.argv[0] === "label" ? `label ${c.argv[2]}` : `${c.argv[3]} ${c.argv[1].slice(API.length)}`));

// No call closes, deletes or reopens an issue.
function assertKept(stub) {
  for (const call of stub.calls().filter((c) => isWrite(c.argv) && c.argv[0] !== "label")) {
    assert.notEqual(call.argv[3], "DELETE", JSON.stringify(call.argv));
    if (call.stdin === "") continue;
    for (const key of ["state", "state_reason"]) assert.ok(!Object.keys(bodyOf(call)).includes(key), JSON.stringify(call.argv));
  }
}

// A finished adoption of the two plans, and the world it left.
function adopted(plans = splitPlans(), before = splitWorld()) {
  const repo = scratch(plans);
  const stub = newStub(splitTable(before));
  const out = adopt(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return { repo, plans, world: afterRun(before, stub), stub, out };
}

test("adopt on a manifest writes every milestone in build order, moves only as the plan shows, then writes the parent, its links and the receipt", { skip }, () => {
  const { repo, stub, out } = adopted();
  assert.equal(
    fold(out.stdout),
    [
      "milestone\t1\t.milestone-feeder/plan-a.md",
      "#A1\t101\twritten",
      "#A2\t102\tmatched",
      "milestone\t2\t.milestone-feeder/plan-b.md",
      "#B1\t201\twritten",
      "#B2\t202\twritten",
      "#B3\t301\tcreated",
      "#B4\t203\tparked",
      "#B5\t204\tparked",
      "parent\t900\tcreated",
      "clean",
      "",
    ].join("\n"),
  );
  assert.deepEqual(wrote(stub), [
    "POST issues/101/comments",
    "PATCH issues/101",
    "PATCH milestones/11",
    "POST milestones",
    "POST issues",
    "POST issues/201/comments",
    "PATCH issues/201",
    "PATCH issues/202",
    "PATCH issues/301",
    "PATCH milestones/12",
    "POST issues",
    "POST issues/900/sub_issues",
    "POST issues/900/sub_issues",
    "POST issues/900/sub_issues",
    "POST issues/900/sub_issues",
    "POST issues/900/sub_issues",
  ]);
  assertKept(stub);
  assert.deepEqual(sent(stub, "milestones", "POST"), [{ title: "v2 - Milestone 2", description: planB().waves }]);
  assert.deepEqual(sent(stub, "issues/101", "PATCH"), [{ title: "New 101", body: "One.\n", labels: [] }]);
  assert.deepEqual(sent(stub, "issues/201/comments", "POST"), [{ body: `${ORIGINAL}\n\nOld 201.\n` }]);
  assert.deepEqual(sent(stub, "issues/201", "PATCH"), [{ title: "New 201", body: "Two.\n", labels: [], milestone: 12 }]);
  assert.deepEqual(sent(stub, "issues/202", "PATCH"), [{ milestone: 12 }]);
  assert.equal(sent(stub, "issues", "POST")[0].milestone, 12);
  assert.deepEqual(sent(stub, "issues/301", "PATCH"), [{ body: "Builds on #201.\n" }]);
  assert.deepEqual(sent(stub, "milestones/11", "PATCH"), [{ description: "Team notes.\n\n- Wave 1: #101, #102\n" }]);
  assert.deepEqual(sent(stub, "milestones/12", "PATCH"), [{ description: "- Wave 1: #201, #202\n- Wave 2: #301, #B4, #B5\n" }]);
  assert.deepEqual(sent(stub, "issues", "POST")[1], { title: PARENT_TITLE, body: expectedBody([11, 12]), labels: ["md-epic"] });
  assert.deepEqual(linksOf(stub), [SUB(900, 101), SUB(900, 201), SUB(900, 102), SUB(900, 202), SUB(900, 301)]);
  assert.equal(manifestOf(repo).parentIssue, 900);

  const first = recordOf(repo, "a");
  assert.deepEqual([first.milestone, first.clean, first.adopted, first.manifest], [11, true, true, MANIFEST]);
  const later = recordOf(repo, "b");
  assert.deepEqual([later.milestone, later.clean, later.adopted], [12, true, true]);
  assert.deepEqual(later.issues["#B4"], { number: 203, body: "Old 203.\n", title: "Title 203", unmoved: true });
});

test("a second run and update on each plan file make no write, and adopt on the recorded plan file runs the manifest", { skip }, () => {
  const { repo, plans, world } = adopted();
  const receipt = manifestBytes(repo);
  for (const file of [MANIFEST, planPath(plans[0])]) {
    const stub = newStub(splitTable(world));
    const out = adopt(repo, stub, file);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.deepEqual(writesOf(stub), [], file);
    assert.equal(manifestBytes(repo), receipt);
    assert.ok(out.stdout.startsWith("milestone\t1\t"), out.stdout);
    assert.ok(out.stdout.endsWith("parent\t900\tmatched\nclean\n"), out.stdout);
    assert.deepEqual(redLines(out.stdout), []);
  }
  for (const p of plans) {
    const stub = newStub(splitTable(world));
    const out = reconcile(repo, stub, p);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.deepEqual(writesOf(stub), [], out.stdout);
  }
});

test("a parked row of a later milestone that is answered is written and moved once by reconcile", { skip }, () => {
  const { repo, world } = adopted();
  const answered = planB({ answered: true });
  rewritePlan(repo, answered);
  const stub = newStub(splitTable(world));
  const out = reconcile(repo, stub, answered);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(wrote(stub), ["POST issues/203/comments", "PATCH issues/203", "PATCH issues/204"]);
  assert.deepEqual(sent(stub, "issues/203/comments", "POST"), [{ body: `${ORIGINAL}\n\nOld 203.\n` }]);
  assert.deepEqual(sent(stub, "issues/203", "PATCH"), [{ title: "Title 203", body: "Four.\n", labels: [], milestone: 12 }]);
  assert.deepEqual(sent(stub, "issues/204", "PATCH"), [{ labels: ["ui"], milestone: 12 }]);
  assert.ok(out.stdout.includes("#B4\t203\tpatched\n") && out.stdout.includes("#B5\t204\tpatched\n"), out.stdout);
  assert.deepEqual(redLines(out.stdout), []);
  assert.ok(!("unmoved" in recordOf(repo, "b").issues["#B4"]));

  const again = newStub(splitTable(afterRun(world, stub)));
  const second = reconcile(repo, again, answered);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), [], second.stdout);
});

test("an adopt rerun writes an answered parked row of a later milestone once, with the labels of its heading", { skip }, () => {
  const repo = scratch(splitPlans());
  const before = splitWorld({ patchFail: [202] });
  const first = newStub(splitTable(before));
  const out = adopt(repo, first);
  assert.equal(out.status, 4, out.stdout + out.stderr);

  const answered = planB({ answered: true });
  answered.rows.find((r) => r.tag === "#B4").labels = ["ui", "risk:light"];
  rewritePlan(repo, answered);
  const world = { ...afterRun(before, first, { failed: true }), patchFail: [] };
  const stub = newStub(splitTable(world));
  const resumed = adopt(repo, stub);
  assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
  assert.ok(wrote(stub).indexOf("label risk:light") >= 0 && wrote(stub).indexOf("label risk:light") < wrote(stub).indexOf("PATCH issues/202"), wrote(stub).join());
  assert.deepEqual(sent(stub, "issues/203", "PATCH"), [{ title: "Title 203", body: "Four.\n", labels: ["ui", "risk:light"], milestone: 12 }]);

  const again = newStub(splitTable(afterRun(world, stub)));
  const second = reconcile(repo, again, answered);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(writesOf(again), [], second.stdout);
});

test("an issue that was to move and is edited, closed, outside or elsewhere gets one red line naming its milestone, no write, and the run ends clean", { skip }, () => {
  for (const [change, number] of [
    [{ body: "Edited since.\n" }, 201],
    [{ labels: ["needs design"] }, 202],
    [{ state: "closed" }, 201],
    [{ author: "stranger" }, 201],
    [{ milestone: 99 }, 201],
    [{ milestone: null }, 202],
  ]) {
    const before = splitWorld();
    Object.assign(before.issues.find((i) => i.number === number), change);
    const { repo, stub, out } = adopted(splitPlans(), before);
    const red = redLines(out.stdout);
    assert.equal(red.length, 1, out.stdout);
    assert.ok(red[0].includes(`#${number}`) && red[0].includes("#12") && red[0].includes("v2 - Milestone 2"), red[0]);
    assert.ok(!wrote(stub).some((w) => w.includes(`issues/${number}`) && !w.includes("sub_issues")), `${JSON.stringify(change)} ${wrote(stub)}`);
    assert.ok(out.stdout.endsWith("parent\t900\tcreated\nclean\n"), out.stdout);
    const tag = number === 201 ? "#B1" : "#B2";
    assert.equal(recordOf(repo, "b").issues[tag].body, null);
    assert.equal(recordOf(repo, "a").adopted, true);
  }
});

test("a run stopped at a write, a link or the parent is an unfinished adoption, and the rerun repeats no milestone, parent, comment or move", { skip }, () => {
  for (const [failure, named, expected] of [
    [
      { patchFail: [202] },
      /build-order position 2: .*HTTP 500: refused/,
      ["PATCH issues/202", "PATCH issues/301", "PATCH milestones/12", "POST issues", ...Array(5).fill("POST issues/900/sub_issues")],
    ],
    [{ linkFail: [202] }, /HTTP 422: link refused/, ["POST issues/900/sub_issues", "POST issues/900/sub_issues"]],
  ]) {
    const repo = scratch(splitPlans());
    const before = splitWorld(failure);
    const first = newStub(splitTable(before));
    const out = adopt(repo, first);
    assert.equal(out.status, 4, out.stdout + out.stderr);
    assert.match(out.stderr, named);
    assert.equal(recordOf(repo, "a").adopted, undefined);
    assert.equal(recordOf(repo, "a").manifest, MANIFEST);
    assert.equal(manifestOf(repo).parentIssue, undefined);
    const refused = reconcile(repo, newStub([]), planA());
    assert.equal(refused.status, 3, refused.stdout + refused.stderr);

    const world = { ...afterRun(before, first, { failed: true }), patchFail: [], linkFail: [] };
    const second = newStub(splitTable(world));
    const resumed = adopt(repo, second);
    assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
    assert.deepEqual(wrote(second), expected);
    assert.equal(recordOf(repo, "a").adopted, true);
    assert.equal(manifestOf(repo).parentIssue, 900);
  }
});

test("a reply to a move that does not hold the target milestone stops the run with exit 4", { skip }, () => {
  const before = splitWorld();
  before.issues.find((i) => i.number === 202).to = 11;
  const repo = scratch(splitPlans());
  const stub = newStub(splitTable(before));
  const out = adopt(repo, stub);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /build-order position 2: .*#202.*#12/);
  assert.equal(wrote(stub).at(-1), "PATCH issues/202");
  assert.equal(recordOf(repo, "a").adopted, undefined);
});

test("a later milestone whose rows are all new moves no issue, and one whose rows are all parked is still created and named in the block", { skip }, () => {
  const fourth = splitPlan("b", 2, "- Wave 1: #N1\n", [{ tag: "#N1", title: "Fresh", body: "New.\n" }], [added("#N1")]);
  const third = splitPlan("c", 3, "- Wave 1: #P1\n", [{ tag: "#P1", title: "Waiting", marker: "parked", body: "" }], [added("#P1")]);
  const before = splitWorld({ issues: [old(101), old(102)], newMilestones: [12, 13] });
  const { stub } = adopted([planA(), fourth, third], before);
  assert.equal(sent(stub, "milestones", "POST").length, 2);
  assert.ok(!stub.calls().some((c) => isWrite(c.argv) && c.stdin.includes('"milestone":13')));
  assert.equal(sent(stub, "issues", "POST").at(-1).body, expectedBody([11, 12, 13]));
  assert.equal(sent(stub, "milestones/13", "PATCH").length, 0);
});

test("a child that already has another parent is reported and not relinked, and a closed parent gets one red line and exit 4", { skip }, () => {
  const { out, stub } = adopted(splitPlans(), splitWorld({ parentOf: { 201: 777 } }));
  assert.match(out.stderr, /#201 already has parent #777/);
  assert.ok(!linksOf(stub).some((a) => JSON.stringify(a) === JSON.stringify(SUB(900, 201))));

  const repo = scratch(splitPlans());
  const closed = newStub(splitTable(splitWorld({ parent: { number: 900, title: PARENT_TITLE, state: "closed", body: "x\n", subs: [] } })));
  const refused = adopt(repo, closed);
  assert.equal(refused.status, 4, refused.stdout + refused.stderr);
  assert.ok(refused.stdout.includes("parent\t900\tclosed\n"), refused.stdout);
  assert.equal(redLines(refused.stdout).length, 1, refused.stdout);
  assert.ok(redLines(refused.stdout)[0].includes("#900"), refused.stdout);
  assert.ok(!wrote(closed).some((w) => w.includes("issues/900")));
  assert.equal(recordOf(repo, "a").adopted, undefined);
});

test("a manifest or plan adopt cannot take stops with one line and no gh call", () => {
  const otherNumber = planB();
  otherNumber.adoption = { ...otherNumber.adoption, milestoneNumber: 8 };
  for (const [plans, manifest, code, named] of [
    // One milestone, because `roadmap.js parse` refuses a longer manifest without these values itself.
    [[planA()], { parentTitle: undefined }, 2, /Parent title:/],
    [[planA()], { parentIntro: undefined }, 2, /Parent intro:/],
    [splitPlans(), { parentIntro: "<!--" }, 2, /Parent intro:/],
    [[planA(), planB({ planFile: "pending" })], {}, 4, /build-order position 2 has no plan file/],
    [[planA(), planB({ planFile: ".milestone-feeder/plan-z.md" })], {}, 4, /build-order position 2 has no plan file/],
    [[planA(), planB({ adoption: undefined })], {}, 2, /plan-b\.md has no adoption section/],
    [[planA(), otherNumber], {}, 2, /#11.*#8/],
  ]) {
    const repo = scratch(plans, { manifest });
    const stub = newStub([]);
    const out = adopt(repo, stub);
    assert.equal(out.status, code, out.stdout + out.stderr);
    assert.equal(lines(out.stdout + out.stderr).length, 1, out.stdout + out.stderr);
    assert.match(out.stderr, named);
    assert.deepEqual(stub.calls(), []);
  }
  const usage = spawnSync(process.execPath, [SCRIPT, "adopt"], { encoding: "utf8" });
  assert.equal(usage.status, 2);
  assert.ok(usage.stderr.includes("adopt <plan file | roadmap manifest>"), usage.stderr);
});

test("a stop found by reading any milestone comes before the first write of any milestone", { skip }, () => {
  const taken = { number: 12, title: "v2 - Milestone 2", state: "open", description: "Someone else's." };
  const existing = splitWorld().milestones[0];
  for (const [over, code, named] of [
    [{ milestones: [] }, 3, /^🔴 .*11/],
    [{ milestones: [existing, taken] }, 3, /^🔴 .*#12.*plan-b\.md/],
    [{ readFail: [202] }, 4, /^deploy: build-order position 2: .*HTTP 500: read failed/],
  ]) {
    const repo = scratch(splitPlans());
    const stub = newStub(splitTable(splitWorld(over)));
    const out = adopt(repo, stub);
    assert.equal(out.status, code, out.stdout + out.stderr);
    const said = lines(out.stdout + out.stderr);
    assert.equal(said.length, 1, out.stdout + out.stderr);
    assert.match(said[0], named);
    assert.deepEqual(writesOf(stub), []);
    assert.equal(fs.existsSync(path.join(repo.dir, ".milestone-feeder", "deploy-a.json")), false);
  }

  const repo = scratch(splitPlans());
  fs.writeFileSync(path.join(repo.dir, ".milestone-feeder", "deploy-b.json"), JSON.stringify({ milestone: 12, clean: false, issues: {} }));
  const worded = { ...taken, description: "Notes.\n- Wave 1: the old order" };
  const stub = newStub(splitTable(splitWorld({ milestones: [existing, worded] })));
  const out = adopt(repo, stub);
  assert.equal(out.status, 3, out.stdout + out.stderr);
  assert.match(out.stdout, /^🔴 .*#12.*Wave/);
  assert.deepEqual(writesOf(stub), []);
});

test("the empty milestone a killed create leaves is reused", { skip }, () => {
  const repo = scratch(splitPlans());
  fs.writeFileSync(path.join(repo.dir, ".milestone-feeder", "deploy-b.json"), JSON.stringify({ milestone: null, clean: false, issues: {} }));
  const before = splitWorld({ newMilestones: [] });
  before.milestones.push({ number: 12, title: "v2 - Milestone 2", state: "open", description: planB().waves });
  const stub = newStub(splitTable(before));
  const out = adopt(repo, stub);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(sent(stub, "milestones", "POST").length, 0);
  assert.equal(sent(stub, "milestones/12", "PATCH").length, 1);
  assert.equal(recordOf(repo, "b").milestone, 12);
});

test("update on the first plan reports no issue of a later milestone as a stray", { skip }, () => {
  const { repo, plans, world } = adopted();
  const out = reconcile(repo, newStub(splitTable(world)), plans[0]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(redLines(out.stdout), []);
});

test("a deleted issue of a split adoption gets one red line and the rest is written and linked", { skip }, () => {
  for (const stderr of ["gh: This issue was deleted (HTTP 410)", "gh: Not Found (HTTP 404)"]) {
    const before = splitWorld();
    before.issues = before.issues.filter((i) => i.number !== 201);
    const repo = scratch(splitPlans());
    const stub = newStub([...splitTable(before), { match: ["api", `${API}issues/201`], status: 1, stderr: `${stderr}\n` }]);
    const out = adopt(repo, stub);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const red = redLines(out.stdout);
    assert.equal(red.length, 1, out.stdout);
    assert.ok(red[0].includes("#201"), red[0]);
    assert.ok(out.stdout.includes("#B1\t201\tkept\n"), out.stdout);
    assert.ok(out.stdout.endsWith("parent\t900\tcreated\nclean\n"), out.stdout);
    assert.deepEqual(linksOf(stub), [SUB(900, 101), SUB(900, 202), SUB(900, 102), SUB(900, 301)]);
  }
});
