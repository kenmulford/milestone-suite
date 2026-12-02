"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const { QUERY } = require("../scripts/deploy.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const temp = tempPool();
const newStub = stubPool();
const API = "repos/{owner}/{repo}/";
const BOM = String.fromCharCode(0xfeff);
const sha = (text) => crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const pages = (items) => JSON.stringify([items]);

// One gh stub table for a single issue: every read the script makes is a row, so an unexpected call exits 99.
function table({ n = 51, body = "Old body\n", author = "ken", graphqlFail = false, editFail = false, file } = {}) {
  const graphql = ["api", "graphql", "-f", `query=${QUERY}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${n}`];
  return [
    { match: ["api", `${API}issues/${n}`], stdout: JSON.stringify({ number: n, state: "open", title: "T", user: { login: author }, created_at: "2026-01-01T00:00:00Z" }) },
    graphqlFail
      ? { match: graphql, status: 1, stderr: "HTTP 500: graphql failed\n" }
      : { match: graphql, stdout: JSON.stringify({ data: { repository: { issue: { title: "T", body, lastEditedAt: null, editor: null } } } }) },
    { match: ["api", `${API}issues/${n}/comments?per_page=100`, "--paginate", "--slurp"], stdout: pages([]) },
    { match: ["api", `${API}issues/${n}/events?per_page=100`, "--paginate", "--slurp"], stdout: "[[]]" },
    { match: ["api", `${API}collaborators/ken/permission`], stdout: JSON.stringify({ permission: "write" }) },
    { match: ["api", `${API}collaborators/stranger/permission`], stdout: JSON.stringify({ permission: "none" }) },
    editFail
      ? { match: ["issue", "edit", String(n), "--body-file", file], status: 1, stderr: "HTTP 500: edit refused\n" }
      : { match: ["issue", "edit", String(n), "--body-file", file], stdout: "" },
  ];
}

// A scratch consumer repo holding a deploy record and the body file to apply.
function scratch(fileText = "New body\n") {
  const dir = temp("apply-body-");
  fs.mkdirSync(path.join(dir, ".milestone-feeder"));
  const record = path.join(dir, ".milestone-feeder", "deploy-test.json");
  fs.writeFileSync(record, `${JSON.stringify({ milestone: 7, clean: true, issues: { "#A": { number: 51, body: "Old body\n" } } }, null, 2)}\n`);
  const file = path.join(dir, "corrected.md");
  if (fileText !== null) fs.writeFileSync(file, fileText);
  return { dir, file, record, recordBytes: fs.readFileSync(record) };
}

const apply = (stub, repo, args) => stub.run(process.execPath, [SCRIPT, "apply-body", ...args], { cwd: repo.dir });
const edits = (stub) => stub.argv().filter((a) => a[0] === "issue");
const errLines = (out) => out.stderr.split("\n").filter(Boolean);

test("a matching hash and a changed body write it with gh issue edit and leave the deploy record alone", { skip }, () => {
  const repo = scratch();
  const stub = newStub(table({ file: repo.file }));
  const out = apply(stub, repo, ["51", repo.file, "--expect", sha("Old body\n")]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(edits(stub), [["issue", "edit", "51", "--body-file", repo.file]]);
  assert.equal(out.stdout, "51\tedited\n");
  assert.deepEqual(fs.readFileSync(repo.record), repo.recordBytes);
});

test("a body equal to the live body ignoring a BOM, CRLF and trailing newlines makes no write and exits 0", { skip }, () => {
  const live = "Line one\r\nline two\r\n\r\n";
  const repo = scratch(`${BOM}Line one\nline two`);
  const stub = newStub(table({ body: live, file: repo.file }));
  const out = apply(stub, repo, ["51", repo.file, "--expect", sha(live)]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(edits(stub), []);
  assert.equal(out.stdout, "51\tunchanged\n");
});

test("a live body that differs from --expect exits 5, prints the live hash and writes nothing", { skip }, () => {
  const repo = scratch();
  const stub = newStub(table({ file: repo.file }));
  const out = apply(stub, repo, ["51", repo.file, "--expect", sha("An older body\n")]);
  assert.equal(out.status, 5, out.stdout + out.stderr);
  assert.equal(out.stdout, `${sha("Old body\n")}\n`);
  assert.deepEqual(edits(stub), []);
  assert.deepEqual(fs.readFileSync(repo.record), repo.recordBytes);
});

test("an outside issue exits 6 with no write, whether --expect matches or not", { skip }, () => {
  for (const expect of [sha("Old body\n"), sha("An older body\n")]) {
    const repo = scratch();
    const stub = newStub(table({ author: "stranger", file: repo.file }));
    const out = apply(stub, repo, ["51", repo.file, "--expect", expect]);
    assert.equal(out.status, 6, out.stdout + out.stderr);
    assert.deepEqual(edits(stub), []);
  }
});

test("a missing --expect, a short one and a non-hex one exit 2 and make no gh call", { skip }, () => {
  for (const tail of [[], ["--expect"], ["--expect", "abc123"], ["--expect", "g".repeat(64)], ["--expect", "a".repeat(65)], ["--expect", sha("x"), "--expect", sha("x")], ["--bogus"]]) {
    const repo = scratch();
    const stub = newStub(table({ file: repo.file }));
    const out = apply(stub, repo, ["51", repo.file, ...tail]);
    assert.equal(out.status, 2, `${tail.join(" ")}: ${out.stdout}${out.stderr}`);
    assert.equal(out.stdout, "");
    assert.equal(errLines(out).length, 1, out.stderr);
    assert.deepEqual(stub.calls(), []);
  }
});

test("a bad issue number or a missing file argument exits 2 and makes no gh call", { skip }, () => {
  const repo = scratch();
  const stub = newStub(table({ file: repo.file }));
  const hash = ["--expect", sha("x")];
  for (const args of [["0", repo.file, ...hash], ["x1", repo.file, ...hash], ["51", ...hash], ["51", "-", ...hash], []]) {
    const out = apply(stub, repo, args);
    assert.equal(out.status, 2, out.stdout + out.stderr);
  }
  assert.deepEqual(stub.calls(), []);
});

test("an unreadable, empty or whitespace-only body file exits 2 and makes no gh call", { skip }, () => {
  for (const text of [null, "", " \r\n\t\n"]) {
    const repo = scratch(text);
    const stub = newStub(table({ file: repo.file }));
    const out = apply(stub, repo, ["51", repo.file, "--expect", sha("Old body\n")]);
    assert.equal(out.status, 2, `${JSON.stringify(text)}: ${out.stdout}${out.stderr}`);
    assert.equal(errLines(out).length, 1, out.stderr);
    assert.deepEqual(stub.calls(), []);
  }
});

test("a failed gh read exits 4 naming the issue and the gh error, with no write", { skip }, () => {
  const repo = scratch();
  const stub = newStub(table({ graphqlFail: true, file: repo.file }));
  const out = apply(stub, repo, ["51", repo.file, "--expect", sha("Old body\n")]);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#51/);
  assert.match(out.stderr, /graphql failed/);
  assert.deepEqual(edits(stub), []);
});

test("a failed gh write exits 4 naming the issue and the gh error and leaves the deploy record alone", { skip }, () => {
  const repo = scratch();
  const stub = newStub(table({ editFail: true, file: repo.file }));
  const out = apply(stub, repo, ["51", repo.file, "--expect", sha("Old body\n")]);
  assert.equal(out.status, 4, out.stdout + out.stderr);
  assert.match(out.stderr, /#51/);
  assert.match(out.stderr, /edit refused/);
  assert.equal(edits(stub).length, 1);
  assert.deepEqual(fs.readFileSync(repo.record), repo.recordBytes);
});

test("apply-body with no --expect exits 2 before any gh call, on every platform", () => {
  const repo = scratch();
  const out = spawnSync(process.execPath, [SCRIPT, "apply-body", "51", repo.file], { cwd: repo.dir, encoding: "utf8" });
  assert.equal(out.status, 2, out.stdout + out.stderr);
  assert.equal(out.stdout, "");
});
