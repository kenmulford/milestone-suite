"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { API, TITLE, pages, writesOf, scratchConsumer, factsRows, permissionRows } = require("./helpers/deploy-world.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const temp = tempPool();
const newStub = stubPool();

const T1 = "2026-01-01T01:00:00Z";
const T2 = "2026-01-01T02:00:00Z";
const T3 = "2026-01-01T03:00:00Z";

const PLAN = ".milestone-feeder/plan-test.md";
const RA = "o/a";
const RB = "o/b";

const comment = (login, createdAt, body) => ({ user: login === null ? null : { login }, created_at: createdAt, body });
const milestone = (number = 7, over = {}) => ({ number, title: TITLE, state: "open", description: "Milestone text\n", ...over });
const issue = (number, over = {}) => ({ number, title: `Issue ${number}`, body: `Body ${number}\n`, ...over });

// Listed out of order, so the file's order is the script's own.
const WORLD = [
  issue(6, { state: "closed", title: "Closed thing", body: "Done before.\n" }),
  issue(4, {
    title: "Export and audit",
    body: "## Summary\n\nAdd an export, and rebuild the audit log.\n",
    labels: [{ name: "risk:heavy" }, "ui"],
    comments: [
      comment("lead", T3, "third"),
      comment("stranger", T2, "stranger comment text"),
      comment(null, T2, "deleted account text"),
      comment("ken", T1, "first"),
    ],
  }),
  issue(5, { title: "Outside secret title", body: "Outside secret body\n", author: "stranger", comments: [comment("stranger", T1, "outside secret comment")] }),
  issue(3, { title: "No headings", body: "Just a sentence with no headings.\n" }),
];

// One gh stub table for one milestone's world: every read the script makes is a row, so an unexpected call exits 99.
function table({ milestones = [milestone()], issues = WORLD, perms = {}, count, fail = {} } = {}) {
  const failed = (match) => ({ match, status: 1, stderr: "HTTP 500: read failed\n" });
  const milestonesArgv = ["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"];
  const listArgv = ["api", `${API}issues?milestone=7&state=all&per_page=100`, "--paginate", "--slurp"];
  const rows = [
    fail.milestones ? failed(milestonesArgv) : { match: milestonesArgv, stdout: pages(milestones) },
    fail.list
      ? failed(listArgv)
      : {
          match: listArgv,
          stdout: pages(
            issues.map((i) => ({
              number: i.number,
              title: i.title,
              state: i.state ?? "open",
              user: { login: i.author ?? "ken" },
              created_at: "2026-01-01T00:00:00Z",
              labels: i.labels === undefined ? [] : i.labels,
              ...(i.pr ? { pull_request: {} } : {}),
            })),
          ),
        },
    { match: ["api", `${API}milestones/7`], stdout: JSON.stringify({ number: 7, open_issues: count ?? issues.length, closed_issues: 0 }) },
  ];
  for (const i of issues)
    rows.push(...factsRows(i, { comments: i.comments ?? [], graphqlFail: fail.graphql === i.number, commentsFail: fail.comments === i.number }));
  rows.push(...permissionRows({ ken: "write", lead: "admin", stranger: "none", ...perms }));
  return rows;
}

const scratch = (opts) => scratchConsumer([{ tag: "#A", title: "A", body: "A.\n" }], { temp, prefix: "read-milestone-", ...opts });

// A consumer repo with no .milestone-feeder/ folder.
function bare() {
  const dir = temp("read-milestone-bare-");
  return { dir };
}

const OUT = path.join("run", "read.json");
const outOf = (repo) => path.join(repo.dir, OUT);
const readOf = (repo) => JSON.parse(fs.readFileSync(outOf(repo), "utf8"));

const read = (stub, repo, args = [OUT, "--milestone", "7"]) =>
  stub.run(process.execPath, [SCRIPT, "read-milestone", ...args], { cwd: repo.dir });

const issueReads = (stub) => stub.argv().filter((a) => a.some((x) => x.includes("issues") || x === "graphql"));
const redLines = (text) => text.split("\n").filter((l) => l.includes("🔴"));

function titleFile(repo, text) {
  const file = path.join(repo.dir, "title.txt");
  fs.writeFileSync(file, text);
  return file;
}

function assertStop(out, repo, pattern) {
  assert.equal(out.status, 3, out.stdout + out.stderr);
  const lines = out.stdout.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, out.stdout);
  assert.ok(lines[0].startsWith("🔴 "), lines[0]);
  assert.match(lines[0], pattern);
  assert.equal(fs.existsSync(outOf(repo)), false);
}

test("the milestone and its issues are written to one file, outside issues as numbers only, with no gh write", { skip }, () => {
  const repo = bare();
  const stub = newStub(table());
  const out = read(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "🔴 Issue #5: holds text from an account without write access, so it is not read.\nread\t7\t2\n");
  assert.deepEqual(readOf(repo), {
    milestone: { number: 7, title: TITLE, description: "Milestone text\n" },
    issues: [
      { number: 3, title: "No headings", body: "Just a sentence with no headings.\n", labels: [], comments: [] },
      {
        number: 4,
        title: "Export and audit",
        body: "## Summary\n\nAdd an export, and rebuild the audit log.\n",
        labels: ["risk:heavy", "ui"],
        comments: [
          { login: "ken", createdAt: T1, body: "first" },
          { login: "lead", createdAt: T3, body: "third" },
        ],
      },
    ],
    closed: [{ number: 6, title: "Closed thing", body: "Done before.\n", neverWritten: true }],
    outside: [5],
  });
  assert.doesNotMatch(out.stdout + out.stderr + fs.readFileSync(outOf(repo), "utf8"), /secret/i);
  assert.deepEqual(writesOf(stub), []);
});

test("a bug, an empty body and a closed outside issue are read by the same rules, and pull requests are left out", { skip }, () => {
  const repo = bare();
  const stub = newStub(
    table({
      issues: [
        issue(1, { labels: [{ name: "bug" }] }),
        issue(2, { body: "" }),
        issue(8, { pr: true }),
        issue(9, { state: "closed", author: "stranger" }),
      ],
    }),
  );
  const out = read(stub, repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(out.stdout, "read\t7\t2\n");
  const file = readOf(repo);
  assert.deepEqual(file.issues.map((i) => [i.number, i.body, i.labels]), [[1, "Body 1\n", ["bug"]], [2, "", []]]);
  assert.deepEqual(file.closed, []);
  assert.deepEqual(file.outside, [9]);
});

test("a milestone with no description is written with an empty one", { skip }, () => {
  for (const description of [null, undefined]) {
    const repo = bare();
    const out = read(newStub(table({ milestones: [milestone(7, { description })] })), repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(readOf(repo).milestone.description, "");
  }
});

test("a permission read that fails counts as no write access", { skip }, () => {
  const repo = bare();
  const rows = table({ issues: [issue(1), issue(2, { author: "ghost" })] });
  rows.unshift({ match: ["api", `${API}collaborators/ghost/permission`], status: 1, stderr: "HTTP 404: not found\n" });
  const out = read(newStub(rows), repo);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(readOf(repo).outside, [2]);
});

test("--title-file selects the milestone with that exact title, in any state", { skip }, () => {
  for (const text of [TITLE, `${TITLE}\n`, `${TITLE}\r\n`]) {
    const repo = bare();
    const stub = newStub(
      table({
        milestones: [milestone(2, { title: `${TITLE} two` }), milestone(3, { title: TITLE.toUpperCase() }), milestone(7, { state: "closed" })],
      }),
    );
    const out = read(stub, repo, [OUT, "--title-file", titleFile(repo, text)]);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(readOf(repo).milestone.number, 7);
  }
});

test("a number or title that matches no milestone, or a title that matches several, exits 3 with one red line and no file", { skip }, () => {
  const repo = bare();
  assertStop(read(newStub(table()), repo, [OUT, "--milestone", "8"]), repo, /number 8/);
  assertStop(read(newStub(table()), repo, [OUT, "--title-file", titleFile(repo, "Other\n")]), repo, /"Other"/);
  const twice = newStub(table({ milestones: [milestone(2), milestone(7, { state: "closed" })] }));
  assertStop(read(twice, repo, [OUT, "--title-file", titleFile(repo, `${TITLE}\n`)]), repo, /#2, #7/);
  assert.deepEqual(issueReads(twice), []);
});

test("a wrong argument shape exits 2 with the usage line and no gh call", { skip }, () => {
  const repo = bare();
  const stub = newStub([]);
  const title = titleFile(repo, `${TITLE}\n`);
  for (const args of [
    ["--milestone", "7"],
    ["", "--milestone", "7"],
    [OUT, "second", "--milestone", "7"],
    [OUT],
    [OUT, "--milestone", "7", "--title-file", title],
    [OUT, "--milestone", "0"],
    [OUT, "--milestone", "07"],
    [OUT, "--milestone", "-1"],
    [OUT, "--milestone", "x"],
    [OUT, "--milestone"],
    [OUT, "--title-file", ""],
    [OUT, "--other", "7"],
  ]) {
    const out = read(stub, repo, args);
    assert.equal(out.status, 2, `${args.join(" ")}: ${out.stdout}${out.stderr}`);
    assert.ok(out.stderr.startsWith("usage: deploy.js"), out.stderr);
    assert.equal(out.stdout, "");
  }
  assert.deepEqual(stub.calls(), []);
  assert.equal(fs.existsSync(outOf(repo)), false);
});

test("the usage line names read-milestone with both of its flags", () => {
  const out = spawnSync(process.execPath, [SCRIPT, "nope"], { cwd: temp("usage-"), encoding: "utf8" });
  assert.equal(out.status, 2);
  assert.ok(out.stderr.includes("deploy.js read-milestone <file> --milestone <number> | --title-file <path>"), out.stderr);
});

test("a title file that cannot be read, is empty, or holds a second line or a control character exits 2 with no gh call", { skip }, () => {
  const repo = bare();
  const stub = newStub([]);
  const files = [path.join(repo.dir, "absent.txt")];
  ["", "\n", "One\nTwo\n", "One\n\n", "Tab\there\n"].forEach((text, i) => {
    const file = path.join(repo.dir, `title-${i}.txt`);
    fs.writeFileSync(file, text);
    files.push(file);
  });
  for (const file of files) {
    const out = read(stub, repo, [OUT, "--title-file", file]);
    assert.equal(out.status, 2, `${file}: ${out.stdout}${out.stderr}`);
    assert.match(out.stderr, /^deploy: (cannot read |the title file )/);
  }
  assert.deepEqual(stub.calls(), []);
  assert.equal(fs.existsSync(outOf(repo)), false);
});

test("a milestone with no open issue that can be planned exits 3 with one red line naming the open outside numbers", { skip }, () => {
  const worlds = [
    [[], /#7 has no open issue that can be planned\.$/],
    [[issue(1, { state: "closed" })], /#7 has no open issue that can be planned\.$/],
    [[issue(2, { author: "stranger" }), issue(1, { author: "stranger" }), issue(3, { state: "closed" })], /#1, #2\.$/],
  ];
  for (const [issues, pattern] of worlds) {
    const repo = bare();
    assertStop(read(newStub(table({ issues })), repo), repo, pattern);
  }
});

const entry = (over = {}) => ({ milestone: 7, clean: true, issues: {}, ...over });

test("a finished deploy record that holds the number exits 3, names the plan file and update, and reads no issue", { skip }, () => {
  for (const record of [entry(), entry({ clean: false, adopted: true })]) {
    const repo = scratch({ record });
    const stub = newStub(table());
    const out = read(stub, repo);
    assertStop(out, repo, /\.milestone-feeder\/plan-test\.md.*\/milestone-feeder:update/);
    assert.deepEqual(issueReads(stub), []);
  }
});

// The plan of a record with `repos`, whose home is the first repo.
const grouped = (record) =>
  scratch({
    record,
    over: {
      home: RA,
      repos: [
        { repo: RA, role: "app", waves: "- Wave 1: #A\n" },
        { repo: RB, role: "service", waves: "- Wave 1: #B\n" },
      ],
      issues: [
        { tag: "#A", title: "A", body: "A.\n", labels: ["logic"], marker: "", repo: RA },
        { tag: "#B", title: "B", body: "B.\n", labels: ["logic"], marker: "", repo: RB },
      ],
    },
  });

test("the home repo's entry of a record with repos counts, and another repo's entry does not", { skip }, () => {
  const home = grouped({ repos: { [RA]: entry(), [RB]: entry({ milestone: 3 }) } });
  assertStop(read(newStub(table()), home), home, /plan-test\.md/);
  const other = grouped({ repos: { [RA]: entry({ milestone: 3 }), [RB]: entry() } });
  const out = read(newStub(table()), other);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(readOf(other).issues.length, 2);
});

test("an unfinished record prints its plan file, exits 0, reads no issue and writes no file", { skip }, () => {
  const repos = [scratch({ record: entry({ clean: false }) }), grouped({ repos: { [RA]: entry({ clean: false }) } })];
  for (const repo of repos) {
    const stub = newStub(table());
    const out = read(stub, repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(out.stdout, `unfinished\t${PLAN}\n`);
    assert.deepEqual(issueReads(stub), []);
    assert.equal(fs.existsSync(outOf(repo)), false);
  }
});

test("a finished record wins over an unfinished one whose plan file sorts first", { skip }, () => {
  const repo = scratch({ record: entry() });
  const dir = path.join(repo.dir, ".milestone-feeder");
  fs.copyFileSync(path.join(dir, "plan-test.md"), path.join(dir, "plan-earlier.md"));
  fs.writeFileSync(path.join(dir, "deploy-earlier.json"), JSON.stringify(entry({ clean: false })));
  assertStop(read(newStub(table()), repo), repo, /plan-test\.md/);
});

test("a record with no plan file, a record of another milestone and a broken plan that holds no such number do not stop the read", { skip }, () => {
  const orphan = scratch();
  fs.writeFileSync(path.join(orphan.dir, ".milestone-feeder", "deploy-gone.json"), "not json");
  fs.writeFileSync(path.join(orphan.dir, ".milestone-feeder", "deploy-lost.json"), JSON.stringify(entry()));
  const elsewhere = scratch({ record: entry({ milestone: 3 }) });
  const broken = grouped({ repos: { [RA]: entry({ milestone: 3 }) } });
  fs.writeFileSync(path.join(broken.dir, PLAN), "not a plan\n");
  for (const repo of [orphan, elsewhere, broken]) {
    const out = read(newStub(table()), repo);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.equal(readOf(repo).milestone.number, 7);
  }
});

test("an unreadable folder, an invalid record beside its plan and a rejected plan of a record with repos that holds the number exit 2", { skip }, () => {
  const folder = bare();
  fs.writeFileSync(path.join(folder.dir, ".milestone-feeder"), "a file, not a folder\n");
  const invalid = scratch({ record: { milestone: 7 } });
  const rejected = grouped({ repos: { [RA]: entry() } });
  fs.writeFileSync(path.join(rejected.dir, PLAN), "not a plan\n");
  for (const [repo, pattern] of [
    [folder, /cannot read \.milestone-feeder/],
    [invalid, /is not a deploy record/],
    [rejected, /^plan-file: /],
  ]) {
    const stub = newStub(table());
    const out = read(stub, repo);
    assert.equal(out.status, 2, out.stdout + out.stderr);
    assert.match(out.stderr, pattern);
    assert.equal(fs.existsSync(outOf(repo)), false);
    assert.deepEqual(issueReads(stub), []);
  }
});

test("a failed gh read, a short issue list and an open issue's malformed labels exit 4 and leave no file", { skip }, () => {
  const worlds = [
    { fail: { milestones: true } },
    { fail: { list: true } },
    { fail: { graphql: 4 } },
    { fail: { comments: 4 } },
    { count: WORLD.length + 1 },
    ...[null, "bug", [{}], [{ name: 1 }], [null]].map((labels) => ({ issues: [issue(1, { labels })] })),
  ];
  for (const world of worlds) {
    const repo = bare();
    const out = read(newStub(table(world)), repo);
    assert.equal(out.status, 4, `${JSON.stringify(world)}: ${out.stdout}${out.stderr}`);
    assert.deepEqual(redLines(out.stdout + out.stderr), []);
    assert.equal(fs.existsSync(outOf(repo)), false);
  }
});

test("an output file that cannot be written exits 4", { skip }, () => {
  const repo = bare();
  fs.mkdirSync(outOf(repo), { recursive: true });
  const out = read(newStub(table()), repo);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /cannot write/);
  assert.equal(out.stdout, "");
});
