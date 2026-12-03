"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../tests/helpers/gh.js");
const {
  API,
  write,
  isWrite,
  writesOf,
  factsRows,
  permissionRows,
} = require("./helpers/deploy-world.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "deploy.js");
const LABELS = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "contracts", "labels.json"),
    "utf8",
  ),
);
const temp = tempPool();
const newStub = stubPool();
const TITLE = "Return an empty CSV when the report has no rows";
const BODY = "## Summary\n\nThe CSV export returns HTTP 500 for zero rows.\n";

const issuePosts = (stub) =>
  stub
    .calls()
    .filter(
      (c) => JSON.stringify(c.argv) === JSON.stringify(write("issues", "POST")),
    );

// One gh stub table for a described world: `pages` are the pages of the milestone's issues, and every read the script makes is a row, so an unexpected call exits 99.
function table(w = {}) {
  const rows = [];
  const pageList = w.pages ?? [[]];
  const issues = pageList.flat();
  const perms = { ken: "write", stranger: "none", ...(w.perms ?? {}) };
  const listed = [
    "api",
    `${API}issues?milestone=3&state=all&per_page=100`,
    "--paginate",
    "--slurp",
  ];
  // `count` is the milestone's open_issues plus closed_issues, pull requests included, and `recount` answers a second read of it.
  const milestone = ["api", `${API}milestones/3`];
  const counts = (open) =>
    JSON.stringify({
      number: 3,
      title: "v1",
      state: "open",
      open_issues: open,
      closed_issues: 0,
    });
  if (w.recount !== undefined)
    rows.push({ match: milestone, once: true, stdout: counts(w.count) });
  rows.push({
    match: milestone,
    stdout: counts(w.recount ?? w.count ?? issues.length),
  });
  if (w.listFail)
    rows.push({ match: listed, status: 1, stderr: "HTTP 502: bad gateway\n" });
  rows.push({
    match: listed,
    stdout: JSON.stringify(
      pageList.map((page) =>
        page.map((i) => ({
          number: i.number,
          title: i.title,
          state: i.state ?? "open",
          user: { login: i.author ?? "ken" },
          created_at: "2026-01-01T00:00:00Z",
          ...(i.pr ? { pull_request: {} } : {}),
        })),
      ),
    ),
  });
  for (const i of issues.filter((x) => !x.pr)) {
    const comments = (i.comments ?? []).map((c) => ({
      created_at: "2026-01-02T00:00:00Z",
      body: c.body,
      user: { login: c.author ?? "ken" },
    }));
    rows.push(...factsRows(i, { body: "", comments }));
    rows.push({
      match: write(`issues/${i.number}/comments`, "POST"),
      stdout: "{}",
    });
  }
  rows.push({
    match: write(`issues/${w.creates ?? 12}/comments`, "POST"),
    stdout: "{}",
  });
  rows.push(...permissionRows(perms));
  rows.push({
    match: ["api", `${API}labels?per_page=100`, "--paginate", "--slurp"],
    stdout: JSON.stringify([(w.labels ?? []).map((name) => ({ name }))]),
  });
  rows.push(
    w.labelFail
      ? {
          match: ["label", "create"],
          status: 1,
          stderr: "HTTP 403: label refused\n",
        }
      : { match: ["label", "create"], stdout: "" },
  );
  rows.push(
    w.createFail
      ? {
          match: write("issues", "POST"),
          status: 1,
          stderr: "HTTP 422: issue refused\n",
        }
      : {
          match: write("issues", "POST"),
          stdout: JSON.stringify({ number: w.creates ?? 12 }),
        },
  );
  return rows;
}

// A scratch folder holding the body and the title file.
function scratch({ body = BODY, title = `${TITLE}\n` } = {}) {
  const dir = temp("deploy-file-");
  fs.writeFileSync(path.join(dir, "body.md"), body);
  fs.writeFileSync(path.join(dir, "title.txt"), title);
  return dir;
}

const flags = (dir, over = {}) => {
  const base = {
    "--body": path.join(dir, "body.md"),
    "--title-file": path.join(dir, "title.txt"),
    "--milestone": "3",
  };
  return Object.entries({ ...base, ...over }).flatMap(([k, v]) =>
    v === null ? [] : [k, v],
  );
};

function file(args, { stub, cwd }) {
  return stub.run(process.execPath, [SCRIPT, "file", ...args], { cwd });
}

// A PATH holding no gh: a call that reaches gh fails with exit 4, so exit 2 proves the script stopped first.
function fileNoGh(args, cwd) {
  return spawnSync(process.execPath, [SCRIPT, "file", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: temp("deploy-file-nopath-") },
  });
}

test(
  "file creates the issue with bug in the milestone and prints the number and created",
  { skip },
  () => {
    const stub = newStub(table());
    const dir = scratch();
    const out = file(flags(dir), { stub, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "12\tcreated\n");
    const posts = issuePosts(stub);
    assert.equal(posts.length, 1);
    assert.deepEqual(JSON.parse(posts[0].stdin), {
      title: TITLE,
      body: BODY,
      labels: ["bug"],
      milestone: 3,
    });
    assert.deepEqual(
      fs.readdirSync(dir).sort(),
      ["body.md", "title.txt"],
      "no plan file and no deploy record",
    );
  },
);

test(
  "file reads before it writes, creates a missing bug label with GitHub's own color and description, and edits none",
  { skip },
  () => {
    const stub = newStub(table());
    const dir = scratch();
    assert.equal(file(flags(dir), { stub, cwd: dir }).status, 0);
    const argv = stub.argv();
    const first = argv.findIndex(isWrite);
    assert.ok(first > 0);
    assert.ok(
      argv.slice(first).every(isWrite),
      "every call after the first write is a write",
    );
    assert.deepEqual(argv[first], [
      "label",
      "create",
      "bug",
      "--color",
      "d73a4a",
      "--description",
      "Something isn't working",
    ]);
    assert.equal(writesOf(stub).length, 2);
    assert.ok(!argv.flat().includes("--force"), "no label is edited");
  },
);

test(
  "file does not create the bug label when it exists, whatever its case",
  { skip },
  () => {
    const stub = newStub(table({ labels: ["Bug"] }));
    const dir = scratch();
    assert.equal(file(flags(dir), { stub, cwd: dir }).status, 0);
    assert.deepEqual(writesOf(stub), [write("issues", "POST")]);
  },
);

test(
  "file passes each --label after bug once, and creates a missing one from contracts/labels.json",
  { skip },
  () => {
    const stub = newStub(table({ labels: ["bug", "ui"] }));
    const dir = scratch();
    const out = file(
      [
        ...flags(dir),
        "--label",
        "ui",
        "--label",
        "risk:heavy",
        "--label",
        "ui",
      ],
      { stub, cwd: dir },
    );
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(issuePosts(stub)[0].stdin).labels, [
      "bug",
      "ui",
      "risk:heavy",
    ]);
    const entry = LABELS.find((l) => l.name === "risk:heavy");
    assert.deepEqual(
      stub.argv().filter((a) => a[0] === "label"),
      [
        [
          "label",
          "create",
          "risk:heavy",
          "--color",
          entry.color,
          "--description",
          entry.description,
        ],
      ],
    );
  },
);

test(
  "a matching open issue is adopted: matched, and nothing is written",
  { skip },
  () => {
    const stub = newStub(table({ pages: [[{ number: 5, title: TITLE }]] }));
    const dir = scratch();
    const out = file(flags(dir), { stub, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "5\tmatched\n");
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "a closed match is listed as closed, never recreated and never reopened",
  { skip },
  () => {
    const stub = newStub(
      table({ pages: [[{ number: 5, title: TITLE, state: "closed" }]] }),
    );
    const dir = scratch();
    const out = file(flags(dir), { stub, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "5\tclosed\n");
    assert.deepEqual(writesOf(stub), []);
  },
);

test(
  "an open match outranks a closed one, and the lowest number wins among open ones",
  { skip },
  () => {
    const world = (issues) => newStub(table({ pages: [issues] }));
    const dir = scratch();
    let stub = world([
      { number: 2, title: TITLE, state: "closed" },
      { number: 9, title: TITLE },
    ]);
    assert.equal(file(flags(dir), { stub, cwd: dir }).stdout, "9\tmatched\n");
    stub = world([
      { number: 6, title: TITLE },
      { number: 4, title: TITLE },
    ]);
    assert.equal(file(flags(dir), { stub, cwd: dir }).stdout, "4\tmatched\n");
  },
);

test(
  "the title is matched exactly over every page, and a pull request or another title never matches",
  { skip },
  () => {
    const dir = scratch();
    const other = newStub(
      table({
        pages: [
          [
            { number: 5, title: `${TITLE}.` },
            { number: 6, title: TITLE, pr: true },
          ],
        ],
      }),
    );
    assert.equal(
      file(flags(dir), { stub: other, cwd: dir }).stdout,
      "12\tcreated\n",
    );
    const second = newStub(
      table({
        pages: [
          [{ number: 5, title: "Another bug" }],
          [{ number: 77, title: TITLE }],
        ],
      }),
    );
    const out = file(flags(dir), { stub: second, cwd: dir });
    assert.equal(out.stdout, "77\tmatched\n");
    assert.deepEqual(writesOf(second), []);
  },
);

test(
  "a list shorter than the milestone's count exits 4 and writes nothing when a count read after it agrees, a longer list goes on, and the count holds pull requests",
  { skip },
  () => {
    const dir = scratch();
    const reads = (stub) =>
      stub
        .calls()
        .filter(
          (c) =>
            JSON.stringify(c.argv) ===
            JSON.stringify(["api", `${API}milestones/3`]),
        ).length;
    const two = [
      { number: 5, title: "Another bug" },
      { number: 6, title: "Third", state: "closed" },
    ];
    const short = newStub(table({ count: 3, recount: 3, pages: [two] }));
    const r = file(flags(dir), { stub: short, cwd: dir });
    assert.equal(r.status, 4, r.stdout + r.stderr);
    assert.equal(
      r.stderr,
      "deploy: gh api issues: milestone #3 counts 3 issues and pull requests, but the list returned 2\n",
    );
    assert.deepEqual(writesOf(short), []);
    assert.equal(reads(short), 2);
    const shrank = newStub(table({ count: 3, recount: 2, pages: [two] }));
    assert.equal(
      file(flags(dir), { stub: shrank, cwd: dir }).stdout,
      "12\tcreated\n",
    );
    const four = [
      ...two,
      { number: 7, title: "Fourth" },
      { number: 8, title: "Fifth", state: "closed" },
    ];
    const grew = newStub(table({ count: 3, recount: 4, pages: [four] }));
    assert.equal(
      file(flags(dir), { stub: grew, cwd: dir }).stdout,
      "12\tcreated\n",
    );
    const longer = newStub(
      table({ count: 2, pages: [[...two, { number: 7, title: "Fourth" }]] }),
    );
    assert.equal(
      file(flags(dir), { stub: longer, cwd: dir }).stdout,
      "12\tcreated\n",
    );
    assert.equal(reads(longer), 1);
    const withPr = newStub(
      table({
        count: 2,
        pages: [
          [
            { number: 5, title: "Another bug" },
            { number: 6, title: TITLE, pr: true },
          ],
        ],
      }),
    );
    assert.equal(
      file(flags(dir), { stub: withPr, cwd: dir }).stdout,
      "12\tcreated\n",
    );
  },
);

const HAND_BODY = `${BODY}\n## Hand checks\n\n- Open the export on a phone (staging)\n`;
const HAND_COMMENT = "## Hand checks\n\n- Open the export on a phone (staging)";
const commentPosts = (stub) =>
  stub
    .calls()
    .filter(
      (c) =>
        isWrite(c.argv) && /\/issues\/\d+\/comments$/.test(c.argv[1] ?? ""),
    );

test(
  "file cuts the hand checks out of the body before it creates the issue and posts them on the created issue",
  { skip },
  () => {
    const stub = newStub(table());
    const dir = scratch({ body: HAND_BODY });
    const out = file(flags(dir), { stub, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "12\tcreated\n");
    assert.deepEqual(JSON.parse(issuePosts(stub)[0].stdin).body, BODY);
    const posts = commentPosts(stub);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].argv[1], `${API}issues/12/comments`);
    assert.deepEqual(JSON.parse(posts[0].stdin), { body: HAND_COMMENT });
    const writes = stub.argv().filter(isWrite);
    assert.ok(
      writes.findIndex((a) => a[1].endsWith("/issues/12/comments")) >
        writes.findIndex((a) => a[1].endsWith("/issues")),
      "the comment follows the create",
    );
  },
);

test(
  "file posts the hand checks on an adopted open issue, and skips the post when a comment of an account with write access holds the text",
  { skip },
  () => {
    const dir = scratch({ body: HAND_BODY });
    const first = newStub(table({ pages: [[{ number: 5, title: TITLE }]] }));
    const out = file(flags(dir), { stub: first, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "5\tmatched\n");
    assert.deepEqual(writesOf(first), [write("issues/5/comments", "POST")]);
    assert.deepEqual(JSON.parse(commentPosts(first)[0].stdin), {
      body: HAND_COMMENT,
    });

    const again = newStub(
      table({
        pages: [
          [
            {
              number: 5,
              title: TITLE,
              comments: [{ body: `${HAND_COMMENT}\n` }],
            },
          ],
        ],
      }),
    );
    assert.equal(
      file(flags(dir), { stub: again, cwd: dir }).stdout,
      "5\tmatched\n",
    );
    assert.deepEqual(writesOf(again), []);

    const stranger = newStub(
      table({
        pages: [
          [
            {
              number: 5,
              title: TITLE,
              comments: [{ body: HAND_COMMENT, author: "stranger" }],
            },
          ],
        ],
      }),
    );
    assert.equal(file(flags(dir), { stub: stranger, cwd: dir }).status, 0);
    assert.equal(commentPosts(stranger).length, 1);
  },
);

test(
  "file posts no hand-check comment on a closed match, and none for no section, a blank section or a fenced heading",
  { skip },
  () => {
    const dir = scratch({ body: HAND_BODY });
    const closed = newStub(
      table({ pages: [[{ number: 5, title: TITLE, state: "closed" }]] }),
    );
    assert.equal(
      file(flags(dir), { stub: closed, cwd: dir }).stdout,
      "5\tclosed\n",
    );
    assert.deepEqual(writesOf(closed), []);

    const fenced = `${BODY}\n\`\`\`\n## Hand checks\n\n- inside\n\`\`\`\n`;
    for (const body of [BODY, `${BODY}\n## Hand checks\n\n`, fenced]) {
      const stub = newStub(table());
      const plain = scratch({ body });
      assert.equal(
        file(flags(plain), { stub, cwd: plain }).stdout,
        "12\tcreated\n",
      );
      assert.deepEqual(commentPosts(stub), []);
      assert.equal(
        JSON.parse(issuePosts(stub)[0].stdin).body,
        body === fenced ? fenced : BODY,
      );
    }
  },
);

test(
  "a failed hand-check post exits 4 with gh's error and its label",
  { skip },
  () => {
    const rows = table();
    rows.unshift({
      match: write("issues/12/comments", "POST"),
      status: 1,
      stderr: "HTTP 403: comment refused\n",
    });
    const dir = scratch({ body: HAND_BODY });
    const out = file(flags(dir), { stub: newStub(rows), cwd: dir });
    assert.equal(out.status, 4);
    assert.match(
      out.stderr,
      /deploy: hand checks comment on #12: HTTP 403: comment refused/,
    );
  },
);

test("filing the same title twice logs one create", { skip }, () => {
  const dir = scratch();
  const first = newStub(table());
  assert.equal(
    file(flags(dir), { stub: first, cwd: dir }).stdout,
    "12\tcreated\n",
  );
  const second = newStub(table({ pages: [[{ number: 12, title: TITLE }]] }));
  assert.equal(
    file(flags(dir), { stub: second, cwd: dir }).stdout,
    "12\tmatched\n",
  );
  assert.equal(issuePosts(first).length + issuePosts(second).length, 1);
});

test(
  "an issue of the same title by an author with no write access is not adopted, and a new one is created",
  { skip },
  () => {
    const stub = newStub(
      table({ pages: [[{ number: 5, title: TITLE, author: "stranger" }]] }),
    );
    const dir = scratch();
    const out = file(flags(dir), { stub, cwd: dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "12\tcreated\n");
    assert.equal(issuePosts(stub).length, 1);
  },
);

test(
  "a title file's one trailing LF or CRLF is removed, so the issue gets the exact title",
  { skip },
  () => {
    for (const title of [TITLE, `${TITLE}\n`, `${TITLE}\r\n`]) {
      const stub = newStub(table());
      const dir = scratch({ title });
      assert.equal(file(flags(dir), { stub, cwd: dir }).status, 0);
      assert.equal(JSON.parse(issuePosts(stub)[0].stdin).title, TITLE);
    }
    const stub = newStub(table({ pages: [[{ number: 5, title: TITLE }]] }));
    const dir = scratch({ title: `${TITLE}\r\n` });
    assert.equal(file(flags(dir), { stub, cwd: dir }).stdout, "5\tmatched\n");
  },
);

test("a missing flag, an unknown flag, a bad value or an unreadable body exits 2 and reaches no gh call", () => {
  const dir = scratch();
  const cases = [
    flags(dir, { "--body": null }),
    flags(dir, { "--title-file": null }),
    flags(dir, { "--milestone": null }),
    [...flags(dir), "--force"],
    [...flags(dir), "extra"],
    [...flags(dir), "--body", path.join(dir, "body.md")],
    flags(dir, { "--milestone": "0" }),
    flags(dir, { "--milestone": "3x" }),
    flags(dir, { "--milestone": "-3" }),
    [...flags(dir), "--label", "bug"],
    [...flags(dir), "--label", "logic"],
    [...flags(dir), "--label"],
    flags(dir, { "--body": path.join(dir, "missing.md") }),
    flags(dir, { "--title-file": path.join(dir, "missing.txt") }),
    flags(dir, { "--body": dir }),
    [],
  ];
  for (const args of cases) {
    const out = fileNoGh(args, dir);
    assert.equal(out.status, 2, `${JSON.stringify(args)}: ${out.stderr}`);
    assert.equal(out.stdout, "");
    assert.ok(
      out.stderr.startsWith("usage: deploy.js") ||
        out.stderr.startsWith("deploy: "),
      out.stderr,
    );
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ["body.md", "title.txt"]);
});

test("an empty body, an empty title file and a multi-line title file exit 2 and reach no gh call", () => {
  const empty = scratch({ body: "" });
  assert.equal(fileNoGh(flags(empty), empty).status, 2);
  for (const title of [
    "",
    "\n",
    "\r\n",
    "  \n",
    `${TITLE}\n\n`,
    `${TITLE}\r\n\r\n`,
    `First line\nSecond line\n`,
    "First\r\nSecond",
    `${TITLE} x`,
    `${TITLE}\tx`,
  ]) {
    const dir = scratch({ title });
    const out = fileNoGh(flags(dir), dir);
    assert.equal(out.status, 2, `${JSON.stringify(title)}: ${out.stderr}`);
    assert.equal(out.stdout, "");
    assert.match(out.stderr, /^deploy: .*title/);
  }
});

test("the usage line names file with its flags, and an unknown subcommand still exits 2", () => {
  const dir = scratch();
  const out = spawnSync(process.execPath, [SCRIPT, "nope"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(out.status, 2);
  assert.ok(
    out.stderr.includes(
      "deploy.js file --body <path> --title-file <path> --milestone <number> [--label <name>]...",
    ),
    out.stderr,
  );
});

test(
  "a failed gh call exits 4 with gh's error and writes nothing further",
  { skip },
  () => {
    const dir = scratch();
    const read = newStub(table({ listFail: true }));
    const a = file(flags(dir), { stub: read, cwd: dir });
    assert.equal(a.status, 4);
    assert.ok(a.stderr.includes("HTTP 502: bad gateway"), a.stderr);
    assert.deepEqual(writesOf(read), []);

    const made = newStub(table({ createFail: true }));
    const b = file(flags(dir), { stub: made, cwd: dir });
    assert.equal(b.status, 4);
    assert.ok(b.stderr.includes("HTTP 422: issue refused"), b.stderr);
    assert.equal(b.stdout, "");

    const label = newStub(table({ labelFail: true }));
    const c = file(flags(dir), { stub: label, cwd: dir });
    assert.equal(c.status, 4);
    assert.ok(c.stderr.includes("HTTP 403: label refused"), c.stderr);
    assert.equal(
      issuePosts(label).length,
      0,
      "the issue is not created after the label failed",
    );
  },
);
