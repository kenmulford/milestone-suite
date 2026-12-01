"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const contractsDir = path.resolve(__dirname, "..", "contracts");

function load(commentsText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outside-test-"));
  fs.copyFileSync(
    path.join(contractsDir, "outside.js"),
    path.join(dir, "outside.js"),
  );
  if (commentsText !== undefined) {
    fs.writeFileSync(path.join(dir, "comments.json"), commentsText);
  }
  return { dir, mod: require(path.join(dir, "outside.js")) };
}

const fixture = JSON.stringify({
  openers: {
    parked: "PARKED ",
    triage: "TRIAGE",
    resolved: "RESOLVED",
    blocked: "BLOCKED ",
    decisionLog: "LOG",
  },
});
const { dir: fixtureDir, mod } = load(fixture);
test.after(() => fs.rmSync(fixtureDir, { recursive: true, force: true }));

const { hasWriteAccess, isOutside } = mod;
const permissions = {
  maintainer: "write",
  owner: "admin",
  reader: "read",
  stranger: "none",
};

function issue(over) {
  return {
    author: "stranger",
    createdAt: "2026-01-01T00:00:00Z",
    editor: null,
    lastEditedAt: null,
    comments: [],
    ...over,
  };
}

test("hasWriteAccess is true for admin and write only", () => {
  assert.equal(hasWriteAccess("admin"), true);
  assert.equal(hasWriteAccess("write"), true);
  for (const p of ["read", "none", "triage", "maintain", "", undefined]) {
    assert.equal(hasWriteAccess(p), false, String(p));
  }
});

test("isOutside is false when the author has write access, with comments or edits", () => {
  assert.equal(isOutside(issue({ author: "maintainer" }), permissions), false);
  assert.equal(
    isOutside(
      issue({
        author: "owner",
        editor: "stranger",
        lastEditedAt: "2026-01-02T00:00:00Z",
        comments: [
          { author: "stranger", createdAt: "2026-01-03T00:00:00Z", body: "hi" },
        ],
      }),
      permissions,
    ),
    false,
  );
});

test("isOutside is true for an unedited issue from an author without write access and no comments", () => {
  assert.equal(isOutside(issue(), permissions), true);
});

test("isOutside is false when the last body edit was made by an account with write access", () => {
  assert.equal(
    isOutside(
      issue({ editor: "maintainer", lastEditedAt: "2026-01-02T00:00:00Z" }),
      permissions,
    ),
    false,
  );
});

test("isOutside is false for a later plain comment from write access, after creation or after the last edit", () => {
  const comment = {
    author: "maintainer",
    createdAt: "2026-01-05T00:00:00Z",
    body: "go ahead",
  };
  assert.equal(isOutside(issue({ comments: [comment] }), permissions), false);
  assert.equal(
    isOutside(
      issue({
        editor: "stranger",
        lastEditedAt: "2026-01-04T00:00:00Z",
        comments: [comment],
      }),
      permissions,
    ),
    false,
  );
});

test("isOutside stays true for a comment at or before the last edit", () => {
  const edit = { editor: "stranger", lastEditedAt: "2026-01-04T00:00:00Z" };
  for (const createdAt of ["2026-01-04T00:00:00Z", "2026-01-03T00:00:00Z"]) {
    assert.equal(
      isOutside(
        issue({
          ...edit,
          comments: [{ author: "maintainer", createdAt, body: "ok" }],
        }),
        permissions,
      ),
      true,
      createdAt,
    );
  }
  assert.equal(
    isOutside(
      issue({
        comments: [
          {
            author: "maintainer",
            createdAt: "2026-01-01T00:00:00Z",
            body: "ok",
          },
        ],
      }),
      permissions,
    ),
    true,
  );
});

test("isOutside stays true for a comment that begins with a suite opener", () => {
  const body = "TRIAGE table follows";
  assert.equal(
    isOutside(
      issue({
        comments: [
          { author: "maintainer", createdAt: "2026-01-05T00:00:00Z", body },
        ],
      }),
      permissions,
    ),
    true,
  );
});

test("isOutside stays true for a suite opener behind a space, a newline or a BOM", () => {
  for (const body of [
    " TRIAGE table",
    "\nTRIAGE table",
    "﻿TRIAGE table",
    "﻿ \n TRIAGE table",
  ]) {
    assert.equal(
      isOutside(
        issue({
          comments: [
            { author: "maintainer", createdAt: "2026-01-05T00:00:00Z", body },
          ],
        }),
        permissions,
      ),
      true,
      JSON.stringify(body),
    );
  }
});

test("isOutside treats a null comment body as empty, so a write-access comment releases the issue", () => {
  assert.equal(
    isOutside(
      issue({
        comments: [
          {
            author: "maintainer",
            createdAt: "2026-01-05T00:00:00Z",
            body: null,
          },
        ],
      }),
      permissions,
    ),
    false,
  );
});

test("isOutside stays true when a lesser account edited after an earlier releasing comment", () => {
  assert.equal(
    isOutside(
      issue({
        editor: "stranger",
        lastEditedAt: "2026-01-06T00:00:00Z",
        comments: [
          {
            author: "maintainer",
            createdAt: "2026-01-05T00:00:00Z",
            body: "go ahead",
          },
        ],
      }),
      permissions,
    ),
    true,
  );
});

test("isOutside is true when the author is null or has no entry in permissions", () => {
  assert.equal(isOutside(issue({ author: null }), permissions), true);
  assert.equal(isOutside(issue({ author: "unknown" }), permissions), true);
});

test("isOutside throws naming comments.json when it is missing or not JSON", () => {
  for (const text of [undefined, "{not json"]) {
    const { dir, mod: m } = load(text);
    try {
      assert.throws(() => m.isOutside(issue(), permissions), /comments\.json/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
