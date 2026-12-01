"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");

const contractsDir = path.resolve(__dirname, "..", "contracts");

function load(commentsText) {
  const dir = makeTemp("outside-test-");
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
    renames: [],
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

const rename = (actor, createdAt) => ({ actor, createdAt });
const renameKinds = {
  none: [],
  byWrite: [rename("maintainer", "2026-01-04T00:00:00Z")],
  strangerBeforeEdit: [rename("stranger", "2026-01-02T00:00:00Z")],
  strangerAfterEdit: [rename("stranger", "2026-01-04T00:00:00Z")],
  strangerAfterComment: [rename("stranger", "2026-01-06T00:00:00Z")],
};
const editKinds = {
  none: {},
  byWrite: { editor: "maintainer", lastEditedAt: "2026-01-03T00:00:00Z" },
  byNone: { editor: "stranger", lastEditedAt: "2026-01-03T00:00:00Z" },
};
const releasingComment = {
  author: "maintainer",
  createdAt: "2026-01-05T00:00:00Z",
  body: "go ahead",
};
// Columns: none, byWrite, strangerBeforeEdit, strangerAfterEdit, strangerAfterComment.
const withoutComment = {
  "maintainer/none": [false, false, true, true, true],
  "maintainer/byWrite": [false, false, false, true, true],
  "maintainer/byNone": [false, false, true, true, true],
  "stranger/none": [true, true, true, true, true],
  "stranger/byWrite": [false, false, false, true, true],
  "stranger/byNone": [true, true, true, true, true],
};
const withComment = [false, false, false, false, true];

test("isOutside over author x last edit x rename x releasing comment", () => {
  for (const author of ["maintainer", "stranger"]) {
    for (const edit of Object.keys(editKinds)) {
      Object.keys(renameKinds).forEach((kind, i) => {
        for (const commented of [false, true]) {
          const expected = (
            commented ? withComment : withoutComment[`${author}/${edit}`]
          )[i];
          assert.equal(
            isOutside(
              issue({
                author,
                ...editKinds[edit],
                renames: renameKinds[kind],
                comments: commented ? [releasingComment] : [],
              }),
              permissions,
            ),
            expected,
            `${author}/${edit}/${kind}/comment=${commented}`,
          );
        }
      });
    }
  }
});

test("isOutside throws a TypeError naming renames when renames is not an array, for any author", () => {
  for (const author of ["maintainer", "stranger"]) {
    for (const renames of [undefined, null, "x", {}, 3]) {
      assert.throws(
        () => isOutside(issue({ author, renames }), permissions),
        (err) => err instanceof TypeError && /renames/.test(err.message),
        `${author} ${String(renames)}`,
      );
    }
  }
});

test("isOutside needs a comment or edit strictly later than the last outside rename", () => {
  const at = "2026-01-05T00:00:00Z";
  assert.equal(
    isOutside(
      issue({
        renames: [rename("stranger", at)],
        comments: [{ ...releasingComment, createdAt: at }],
      }),
      permissions,
    ),
    true,
  );
  assert.equal(
    isOutside(
      issue({
        author: "maintainer",
        editor: "maintainer",
        lastEditedAt: at,
        renames: [rename("stranger", at)],
      }),
      permissions,
    ),
    true,
  );
});

test("isOutside counts a rename with a null actor or no entry in permissions as one without write access", () => {
  for (const actor of [null, "unknown", "reader"]) {
    assert.equal(
      isOutside(
        issue({
          author: "maintainer",
          renames: [rename(actor, "2026-01-02T00:00:00Z")],
        }),
        permissions,
      ),
      true,
      String(actor),
    );
  }
});

test("isOutside stays true for a rename with an unreadable date, whatever follows", () => {
  for (const createdAt of ["not a date", null, undefined]) {
    assert.equal(
      isOutside(
        issue({
          author: "maintainer",
          editor: "maintainer",
          lastEditedAt: "2026-01-03T00:00:00Z",
          renames: [rename("stranger", createdAt)],
          comments: [releasingComment],
        }),
        permissions,
      ),
      true,
      String(createdAt),
    );
  }
});

test("isOutside treats a null or non-object rename as an outside rename with an unreadable date", () => {
  for (const bad of [null, 7, "x"]) {
    assert.equal(
      isOutside(
        issue({
          author: "maintainer",
          renames: [bad],
          comments: [releasingComment],
        }),
        permissions,
      ),
      true,
      String(bad),
    );
  }
});

test("isOutside releases nothing for a comment with an unreadable date", () => {
  assert.equal(
    isOutside(
      issue({
        renames: [rename("stranger", "2026-01-02T00:00:00Z")],
        comments: [{ ...releasingComment, createdAt: "not a date" }],
      }),
      permissions,
    ),
    true,
  );
});

test("isOutside releases on an edit in the same second as creation when nothing was renamed", () => {
  assert.equal(
    isOutside(
      issue({ editor: "maintainer", lastEditedAt: "2026-01-01T00:00:00Z" }),
      permissions,
    ),
    false,
  );
});

test("isOutside reads comments.json only for an issue it cannot settle without comments", () => {
  const { dir, mod: m } = load(undefined);
  try {
    assert.equal(
      m.isOutside(issue({ author: "maintainer" }), permissions),
      false,
    );
    assert.equal(
      m.isOutside(
        issue({ editor: "maintainer", lastEditedAt: "2026-01-02T00:00:00Z" }),
        permissions,
      ),
      false,
    );
    assert.throws(
      () =>
        m.isOutside(
          issue({ renames: [rename("stranger", "2026-01-02T00:00:00Z")] }),
          permissions,
        ),
      /comments\.json/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isOutside stays true for an author without write access whose edit date cannot be read, even when the editor has write access", () => {
  const releasing = {
    author: "maintainer",
    createdAt: "2026-06-01T00:00:00Z",
    body: "ok",
  };
  for (const lastEditedAt of ["not a date", "", "2026-13-45"]) {
    for (const author of ["stranger", "reader"]) {
      assert.equal(
        isOutside(
          issue({
            author,
            editor: "maintainer",
            lastEditedAt,
            comments: [releasing],
          }),
          permissions,
        ),
        true,
        `${author} ${lastEditedAt}`,
      );
    }
  }
  assert.equal(
    isOutside(
      issue({
        author: "maintainer",
        editor: "maintainer",
        lastEditedAt: "not a date",
      }),
      permissions,
    ),
    false,
  );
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
