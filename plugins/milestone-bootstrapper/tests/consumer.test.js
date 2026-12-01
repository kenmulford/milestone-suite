"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("../../../tests/helpers/temp.js");
const {
  readText,
  resolveInside,
  writeFileAtomic,
  start,
} = require("../scripts/consumer.js");

const NO_LINKS = { skip: process.platform === "win32" };
const NO_MODES = { skip: process.platform === "win32" };
const VAR = "NoDefaultCurrentDirectoryInExePath";

const temps = [];
test.after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

function temp(prefix = "consumer-") {
  const dir = makeTemp(prefix);
  temps.push(dir);
  return dir;
}

function mode(file) {
  return fs.statSync(file).mode & 0o777;
}

test("readText strips one leading BOM and folds CRLF", () => {
  const dir = temp();
  const file = path.join(dir, "a.txt");
  fs.writeFileSync(file, "\uFEFFone\r\ntwo\r\n");
  assert.equal(readText(file), "one\ntwo\n");
  fs.writeFileSync(file, "\uFEFF\uFEFFx\r\n");
  assert.equal(readText(file), "\uFEFFx\n");
  fs.writeFileSync(file, "a\rb\nc");
  assert.equal(readText(file), "a\rb\nc");
  assert.throws(() => readText(path.join(dir, "missing")), { code: "ENOENT" });
});

test("resolveInside returns the real path of an existing file", () => {
  const repo = temp();
  fs.mkdirSync(path.join(repo, "a"));
  fs.writeFileSync(path.join(repo, "a", "f.txt"), "x");
  assert.deepEqual(resolveInside(repo, path.join("a", "f.txt")), {
    file: path.join(repo, "a", "f.txt"),
    exists: true,
  });
});

test("resolveInside puts an absent target under its nearest existing folder", () => {
  const repo = temp();
  fs.mkdirSync(path.join(repo, "a"));
  assert.deepEqual(resolveInside(repo, path.join("a", "new.txt")), {
    file: path.join(repo, "a", "new.txt"),
    exists: false,
  });
  assert.deepEqual(resolveInside(repo, path.join("x", "y", "z.txt")), {
    file: path.join(repo, "x", "y", "z.txt"),
    exists: false,
  });
  assert.deepEqual(fs.readdirSync(repo), ["a"]);
});

test("a name such as ..foo inside the repo is inside", () => {
  const repo = temp();
  fs.mkdirSync(path.join(repo, "..foo"));
  fs.writeFileSync(path.join(repo, "..foo", "f.txt"), "x");
  assert.deepEqual(resolveInside(repo, path.join("..foo", "f.txt")), {
    file: path.join(repo, "..foo", "f.txt"),
    exists: true,
  });
  assert.deepEqual(resolveInside(repo, "..bar"), {
    file: path.join(repo, "..bar"),
    exists: false,
  });
});

test("a path that leaves the repo lexically is refused", () => {
  const repo = temp();
  assert.throws(
    () => resolveInside(repo, path.join("..", "other.txt")),
    (err) => err instanceof Error && err.message.includes("other.txt"),
  );
});

test("a link inside the repo to a file inside is followed", NO_LINKS, () => {
  const repo = temp();
  fs.mkdirSync(path.join(repo, "real"));
  fs.writeFileSync(path.join(repo, "real", "f.txt"), "x");
  fs.symlinkSync(path.join("real", "f.txt"), path.join(repo, "link.txt"));
  assert.deepEqual(resolveInside(repo, "link.txt"), {
    file: path.join(repo, "real", "f.txt"),
    exists: true,
  });
});

test("a link to a file outside the repo is refused and the message names the path", NO_LINKS, () => {
  const repo = temp();
  const outside = temp();
  fs.writeFileSync(path.join(outside, "f.txt"), "x");
  fs.symlinkSync(path.join(outside, "f.txt"), path.join(repo, "link.txt"));
  assert.throws(
    () => resolveInside(repo, "link.txt"),
    (err) =>
      err instanceof Error && err.message.includes(path.join(repo, "link.txt")),
  );
});

test("a linked folder leading outside is refused for an existing and for an absent target", NO_LINKS, () => {
  const repo = temp();
  const outside = temp();
  fs.writeFileSync(path.join(outside, "f.txt"), "x");
  fs.symlinkSync(outside, path.join(repo, "dir"), "dir");
  for (const rel of ["dir/f.txt", "dir/new.txt", "dir/deeper/new.txt"]) {
    assert.throws(
      () => resolveInside(repo, rel),
      (err) => err instanceof Error && err.message.includes("dir"),
      rel,
    );
  }
  assert.deepEqual(fs.readdirSync(outside), ["f.txt"]);
});

test("a dangling link is refused", NO_LINKS, () => {
  const repo = temp();
  fs.symlinkSync(path.join(repo, "nowhere"), path.join(repo, "link.txt"));
  assert.throws(
    () => resolveInside(repo, "link.txt"),
    (err) =>
      err instanceof Error && err.message.includes(path.join(repo, "link.txt")),
  );
  assert.ok(!fs.existsSync(path.join(repo, "nowhere")));
});

test("a file where a folder must be is refused", () => {
  const repo = temp();
  fs.writeFileSync(path.join(repo, "a"), "x");
  for (const rel of ["a/b.txt", "a/b/c.txt"]) {
    assert.throws(
      () => resolveInside(repo, rel),
      (err) => err instanceof Error && err.message.includes(path.join(repo, "a")),
      rel,
    );
  }
});

test("a repo path reached through a link resolves under the real repo", NO_LINKS, () => {
  const root = temp();
  const repo = path.join(root, "repo");
  fs.mkdirSync(path.join(repo, "sub"), { recursive: true });
  fs.writeFileSync(path.join(repo, "f.txt"), "x");
  const via = path.join(root, "via");
  fs.symlinkSync(repo, via, "dir");
  fs.symlinkSync(path.join(repo, "sub"), path.join(repo, "inner"), "dir");
  assert.deepEqual(resolveInside(via, "f.txt"), {
    file: path.join(repo, "f.txt"),
    exists: true,
  });
  assert.deepEqual(resolveInside(via, "inner/new.txt"), {
    file: path.join(repo, "sub", "new.txt"),
    exists: false,
  });
  assert.deepEqual(resolveInside(via, "fresh/new.txt"), {
    file: path.join(repo, "fresh", "new.txt"),
    exists: false,
  });
});

test("a repo that does not exist is refused", () => {
  const repo = path.join(temp(), "missing");
  assert.throws(
    () => resolveInside(repo, "f.txt"),
    (err) => err instanceof Error && err.message.includes("missing"),
  );
});

test("writeFileAtomic creates the folder, writes the text and leaves no temp file", () => {
  const dir = temp();
  const file = path.join(dir, "a", "b", "f.txt");
  writeFileAtomic(file, "hello\n");
  assert.equal(fs.readFileSync(file, "utf8"), "hello\n");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["f.txt"]);
  writeFileAtomic(file, "again\n");
  assert.equal(fs.readFileSync(file, "utf8"), "again\n");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["f.txt"]);
});

test("writeFileAtomic keeps the mode of an existing target whatever the umask", NO_MODES, () => {
  const dir = temp();
  const before = process.umask(0o022);
  try {
    for (const bits of [0o600, 0o664]) {
      const file = path.join(dir, `f-${bits.toString(8)}.txt`);
      fs.writeFileSync(file, "old");
      fs.chmodSync(file, bits);
      writeFileAtomic(file, "new", 0o644);
      assert.equal(fs.readFileSync(file, "utf8"), "new");
      assert.equal(mode(file), bits);
    }
  } finally {
    process.umask(before);
  }
});

test("writeFileAtomic gives a new file the mode it was passed", NO_MODES, () => {
  const dir = temp();
  const before = process.umask(0o022);
  try {
    const file = path.join(dir, "new.txt");
    writeFileAtomic(file, "x", 0o664);
    assert.equal(mode(file), 0o664);
  } finally {
    process.umask(before);
  }
});

test("writeFileAtomic creates the temp file with no group or other access for a private target and still rewrites a read-only one", NO_MODES, (t) => {
  const dir = temp();
  const created = [];
  const realChmod = fs.chmodSync;
  t.mock.method(fs, "chmodSync", (file, bits) => {
    created.push(mode(file));
    return realChmod(file, bits);
  });
  const before = process.umask(0);
  try {
    for (const bits of [0o600, 0o444]) {
      const file = path.join(dir, `f-${bits.toString(8)}.txt`);
      fs.writeFileSync(file, "old");
      realChmod(file, bits);
      writeFileAtomic(file, "new");
      assert.equal(fs.readFileSync(file, "utf8"), "new");
      assert.equal(mode(file), bits);
    }
  } finally {
    process.umask(before);
  }
  assert.equal(created.length, 2);
  for (const bits of created) assert.equal(bits & 0o077, 0, bits.toString(8));
});

test("writeFileAtomic removes the temp file when the rename fails", (t) => {
  const dir = temp();
  const file = path.join(dir, "f.txt");
  fs.writeFileSync(file, "old");
  t.mock.method(fs, "renameSync", () => {
    throw new Error("rename blocked");
  });
  assert.throws(() => writeFileAtomic(file, "new"), /rename blocked/);
  assert.equal(fs.readFileSync(file, "utf8"), "old");
  assert.deepEqual(fs.readdirSync(dir), ["f.txt"]);
});

test("start sets NoDefaultCurrentDirectoryInExePath and returns utf8 output", () => {
  const saved = process.env[VAR];
  delete process.env[VAR];
  const show = ["-p", `process.env.${VAR}`];
  try {
    const own = start(process.execPath, show);
    assert.equal(own.stdout, "1\n");
    assert.equal(process.env[VAR], "1");

    const given = start(process.execPath, show, { env: { [VAR]: "0" } });
    assert.equal(given.stdout, "1\n");

    const cwd = temp();
    const there = start(process.execPath, ["-p", "process.cwd()"], { cwd });
    assert.equal(fs.realpathSync.native(there.stdout.trim()), cwd);
  } finally {
    if (saved === undefined) delete process.env[VAR];
    else process.env[VAR] = saved;
  }
});
