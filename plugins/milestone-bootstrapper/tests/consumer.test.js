"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { createGhStub, skip } = require("../../../tests/helpers/gh.js");
const { git } = require("../../../tests/helpers/repo.js");
const {
  Failure,
  checkBranchName,
  childEnv,
  ghReady,
  hostFromUrl,
  parseExactJson,
  printed,
  readDriver,
  readText,
  resolveInside,
  writeFileAtomic,
  start,
} = require("../scripts/consumer.js");

const NO_LINKS = { skip: process.platform === "win32" };
const NO_MODES = { skip: process.platform === "win32" };
const NO_NL = {
  skip:
    process.platform === "win32" &&
    "a Windows folder name cannot hold a newline",
};
const VAR = "NoDefaultCurrentDirectoryInExePath";

const makeDir = tempPool();
const temp = (prefix = "consumer-") => makeDir(prefix);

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

test(
  "a link to a file outside the repo is refused and the message names the path",
  NO_LINKS,
  () => {
    const repo = temp();
    const outside = temp();
    fs.writeFileSync(path.join(outside, "f.txt"), "x");
    fs.symlinkSync(path.join(outside, "f.txt"), path.join(repo, "link.txt"));
    assert.throws(
      () => resolveInside(repo, "link.txt"),
      (err) =>
        err instanceof Error &&
        err.message.includes(path.join(repo, "link.txt")),
    );
  },
);

test(
  "a linked folder leading outside is refused for an existing and for an absent target",
  NO_LINKS,
  () => {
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
  },
);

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
      (err) =>
        err instanceof Error && err.message.includes(path.join(repo, "a")),
      rel,
    );
  }
});

test(
  "a repo path reached through a link resolves under the real repo",
  NO_LINKS,
  () => {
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
  },
);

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

test(
  "writeFileAtomic keeps the mode of an existing target whatever the umask",
  NO_MODES,
  () => {
    const dir = temp();
    const before = process.umask(0o022);
    try {
      for (const bits of [0o600, 0o664]) {
        const file = path.join(dir, `f-${bits.toString(8)}.txt`);
        fs.writeFileSync(file, "old");
        fs.chmodSync(file, bits);
        writeFileAtomic(file, "new");
        assert.equal(fs.readFileSync(file, "utf8"), "new");
        assert.equal(mode(file), bits);
      }
    } finally {
      process.umask(before);
    }
  },
);

test(
  "writeFileAtomic creates the temp file with no group or other access for a private target and still rewrites a read-only one",
  NO_MODES,
  (t) => {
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
  },
);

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

const BOM = String.fromCharCode(0xfeff);
const PRINT_ENV = ["-p", "JSON.stringify(process.env)"];
const REDIRECTS = [
  "GH_REPO",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_NAMESPACE",
  "GIT_OBJECT_DIRECTORY",
  "CLICOLOR_FORCE",
  "GH_FORCE_TTY",
];

function withEnv(values, fn) {
  const saved = {};
  for (const key of Object.keys(values)) saved[key] = process.env[key];
  Object.assign(process.env, values);
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

for (const name of REDIRECTS) {
  test(`start runs the child without ${name}, from the process env and from a given env`, () => {
    withEnv({ [name]: "elsewhere" }, () => {
      const own = JSON.parse(start(process.execPath, PRINT_ENV).stdout);
      assert.ok(!(name in own), name);
      const given = JSON.parse(
        start(process.execPath, PRINT_ENV, {
          env: { ...process.env, [name]: "elsewhere" },
        }).stdout,
      );
      assert.ok(!(name in given), name);
    });
  });
}

test("start sets NO_COLOR=1 and keeps GH_HOST and the tokens", () => {
  withEnv(
    {
      GH_HOST: "ghe.example.com",
      GH_TOKEN: "t1",
      GITHUB_TOKEN: "t2",
      NO_COLOR: "",
    },
    () => {
      const env = JSON.parse(start(process.execPath, PRINT_ENV).stdout);
      assert.equal(env.NO_COLOR, "1");
      assert.equal(env.GH_HOST, "ghe.example.com");
      assert.equal(env.GH_TOKEN, "t1");
      assert.equal(env.GITHUB_TOKEN, "t2");
    },
  );
});

test("childEnv drops a redirect in any letter case on Windows and only the exact name elsewhere", () => {
  const env = { gh_repo: "x", Git_Dir: "y", PATH: "p", GH_HOST: "h" };
  assert.deepEqual(childEnv(env, "win32"), {
    PATH: "p",
    GH_HOST: "h",
    NO_COLOR: "1",
    [VAR]: "1",
  });
  assert.deepEqual(Object.keys(childEnv(env, "linux")).sort(), [
    "GH_HOST",
    "Git_Dir",
    "NO_COLOR",
    "NoDefaultCurrentDirectoryInExePath",
    "PATH",
    "gh_repo",
  ]);
});

test("readText throws '<file> is not UTF-8' for bytes that do not decode", () => {
  const dir = temp();
  const file = path.join(dir, "bad.txt");
  for (const bytes of [
    [0x61, 0xff, 0x62],
    [0xef, 0xbb, 0xbf, 0xc3],
    [0xed, 0xa0, 0x80],
  ]) {
    fs.writeFileSync(file, Buffer.from(bytes));
    assert.throws(
      () => readText(file),
      (err) => err.message === `${file} is not UTF-8`,
    );
  }
  fs.writeFileSync(file, Buffer.from(`${BOM}café\r\n`, "utf8"));
  assert.equal(readText(file), "café\n");
});

function driverRepo(text) {
  const repo = temp("consumer-driver-");
  fs.mkdirSync(path.join(repo, ".milestone-config"));
  if (text !== null)
    fs.writeFileSync(path.join(repo, ".milestone-config", "driver.json"), text);
  return repo;
}
const driverFile = (repo) =>
  path.join(repo, ".milestone-config", "driver.json");

test("readDriver reads the object and names the file it read", () => {
  const repo = driverRepo(`${BOM}{"a":1}\r\n`);
  assert.deepEqual(readDriver(repo), {
    file: driverFile(repo),
    driver: { a: 1 },
  });
});

test("readDriver names the file when it is missing", () => {
  const repo = driverRepo(null);
  assert.throws(
    () => readDriver(repo),
    (err) => err instanceof Failure && err.message.includes(driverFile(repo)),
  );
});

test("readDriver answers invalid JSON with '<file> is not valid JSON' and quotes none of the file", () => {
  const repo = driverRepo('hunter2 {"token": "s3cret"');
  assert.throws(
    () => readDriver(repo),
    (err) =>
      err instanceof Failure &&
      err.message === `${driverFile(repo)} is not valid JSON`,
  );
});

test("readDriver refuses a driver.json that is not UTF-8", () => {
  const repo = driverRepo(Buffer.from([0x7b, 0xff, 0x7d]));
  assert.throws(
    () => readDriver(repo),
    (err) =>
      err instanceof Failure &&
      err.message.endsWith("driver.json is not UTF-8"),
  );
});

test("readDriver refuses a driver.json that is not an object", () => {
  const repo = driverRepo("[]");
  assert.throws(() => readDriver(repo), /must hold a JSON object/);
});

test(
  "readDriver refuses a driver.json that is a link leading outside the repo",
  NO_LINKS,
  () => {
    const repo = driverRepo(null);
    const outside = temp();
    fs.writeFileSync(path.join(outside, "d.json"), '{"a":1}');
    fs.symlinkSync(path.join(outside, "d.json"), driverFile(repo));
    assert.throws(
      () => readDriver(repo),
      (err) =>
        err instanceof Failure &&
        err.message.includes(driverFile(repo)) &&
        err.message.includes("leads outside"),
    );
  },
);

test("checkBranchName refuses a name with a lone surrogate as not well-formed Unicode", () => {
  assert.throws(
    () => checkBranchName("a\uD800b", "key"),
    (err) =>
      err instanceof Failure &&
      err.message.includes("is not well-formed Unicode"),
  );
  checkBranchName("café", "key");
});

test("hostFromUrl returns the hostname alone, because gh refuses a port in --hostname", () => {
  assert.equal(
    hostFromUrl("https://ghe.example.com/o/r", "gh repo view"),
    "ghe.example.com",
  );
  assert.equal(
    hostFromUrl("https://ghe.example.com:8443/o/r", "gh repo view"),
    "ghe.example.com",
  );
  assert.equal(
    hostFromUrl("https://github.com:443/o/r", "gh repo view"),
    "github.com",
  );
});

for (const url of [undefined, null, "", "nope", 42, "https://"]) {
  test(`hostFromUrl refuses ${JSON.stringify(url)} naming the call`, () => {
    assert.throws(
      () => hostFromUrl(url, "gh repo view"),
      (err) =>
        err instanceof Failure &&
        err.message === "gh repo view did not print a usable url",
    );
  });
}

function originRepo(url) {
  const repo = temp("consumer-origin-");
  git(repo, ["init", "--initial-branch=main"]);
  if (url !== null) git(repo, ["remote", "add", "origin", url]);
  return repo;
}

function ready(stub, repo) {
  const saved = process.env.PATH;
  process.env.PATH = stub.env().PATH;
  try {
    return ghReady(repo);
  } finally {
    process.env.PATH = saved;
  }
}

function stubbed(t, table) {
  const stub = createGhStub(table);
  t.after(() => stub.dispose());
  return stub;
}

const AUTH_OK = { match: ["auth", "status"] };
const VIEW_JSON = ["repo", "view", "--json", "nameWithOwner"];

for (const [url, host] of [
  ["https://ghe.example.com/o/r", "ghe.example.com"],
  ["https://user@ghe.example.com:8443/o/r.git", "ghe.example.com"],
  ["ssh://git@ghe.example.com:2222/o/r.git", "ghe.example.com"],
  ["ssh://ghe.example.com/o/r.git", "ghe.example.com"],
  ["git@ghe.example.com:o/r.git", "ghe.example.com"],
  ["ghe.example.com:o/r.git", "ghe.example.com"],
  ["https://$(touch pwned).example.com/o/r", null],
  ["https://exa mple.com/o/r", null],
  ["git@bad host:o/r.git", null],
  ["https://[::1]/o/r", null],
  ["/tmp/some/origin.git", null],
]) {
  test(
    `ghReady with origin ${url} runs ${host === null ? "the plain gh auth status" : `gh auth status --hostname ${host}`}`,
    { skip },
    (t) => {
      const stub = stubbed(t, [AUTH_OK]);
      assert.equal(ready(stub, originRepo(url)), true);
      assert.deepEqual(stub.argv(), [
        host === null
          ? ["auth", "status"]
          : ["auth", "status", "--hostname", host],
      ]);
    },
  );
}

test(
  "ghReady with a signed-out second host is not ready after the repo view fails too",
  { skip },
  (t) => {
    const stub = stubbed(t, [
      { match: ["auth", "status", "--hostname", "ghe.example.com"], status: 1 },
      { match: ["repo", "view"], status: 1 },
      AUTH_OK,
    ]);
    assert.equal(ready(stub, originRepo("https://ghe.example.com/o/r")), false);
    assert.deepEqual(stub.argv(), [
      ["auth", "status", "--hostname", "ghe.example.com"],
      VIEW_JSON,
    ]);
  },
);

test(
  "ghReady with an SSH host alias that auth status does not know is ready when the repo view works",
  { skip },
  (t) => {
    const stub = stubbed(t, [
      { match: ["auth", "status"], status: 1 },
      { match: ["repo", "view"], stdout: "{}" },
    ]);
    assert.equal(ready(stub, originRepo("git@work-alias:o/r.git")), true);
    assert.deepEqual(stub.argv(), [
      ["auth", "status", "--hostname", "work-alias"],
      VIEW_JSON,
    ]);
  },
);

test(
  "ghReady with no origin runs the plain probe, and a signed-in answer needs no repo view",
  { skip },
  (t) => {
    const stub = stubbed(t, [AUTH_OK, { match: ["repo", "view"], status: 1 }]);
    assert.equal(ready(stub, originRepo(null)), true);
    assert.deepEqual(stub.argv(), [["auth", "status"]]);
  },
);

test(
  "ghReady in a folder that is not a repo runs the plain probe",
  { skip },
  (t) => {
    const stub = stubbed(t, [AUTH_OK]);
    assert.equal(ready(stub, temp("consumer-norepo-")), true);
    assert.deepEqual(stub.argv(), [["auth", "status"]]);
  },
);

test("ghReady with no gh on PATH is not ready", { skip }, () => {
  const empty = temp("consumer-nopath-");
  const repo = originRepo("https://ghe.example.com/o/r");
  const saved = process.env.PATH;
  process.env.PATH = empty;
  try {
    assert.equal(ghReady(repo), false);
  } finally {
    process.env.PATH = saved;
  }
});

test("parseExactJson returns the parsed value and refuses an integer literal outside the safe range", () => {
  assert.deepEqual(parseExactJson('{"a":[1,{"b":2}],"c":"x"}', "f.json"), {
    a: [1, { b: 2 }],
    c: "x",
  });
  for (const text of [
    "9007199254740993",
    "-9007199254740993",
    '{"a":9007199254740993}',
    '{"a":{"b":[0,9007199254740993]}}',
    "123456789012345678901234567890",
  ]) {
    assert.throws(
      () => parseExactJson(text, "f.json"),
      (err) =>
        err instanceof Failure &&
        /^f\.json holds a number JavaScript cannot hold exactly: -?\d+$/.test(
          err.message,
        ),
      text,
    );
  }
});

test("parseExactJson passes 1e3, 1.0, -0, the safe limits and a number inside a string", () => {
  for (const text of [
    "1e3",
    "1.0",
    "-0",
    "9007199254740991",
    "-9007199254740991",
    "9007199254740992",
    '{"a":[1e3,1.0,-0]}',
    '"9007199254740993"',
    '{"a":"9007199254740993"}',
  ]) {
    assert.doesNotThrow(() => parseExactJson(text, "f.json"), text);
  }
  assert.ok(Object.is(parseExactJson("-0", "f"), -0));
});

test("parseExactJson compares exact decimals: what prints back as the same number passes", () => {
  for (const text of [
    "0.1",
    "-0.0",
    "0e5",
    "1.5e300",
    "5e-324",
    "1E3",
    "1e+3",
    "10e-1",
    "100e-2",
    "0.5e1",
    "123456789012345.6",
    '{"a":[0.1,1.5e300,-0.0,0e5]}',
  ]) {
    assert.doesNotThrow(() => parseExactJson(text, "f.json"), text);
  }
});

test("parseExactJson refuses a literal whose printed form is another number", () => {
  for (const text of [
    "0.1000000000000000055",
    "9007199254740993e0",
    "90071992547409930e-1",
    "1e400",
    "-1e400",
    "1e-400",
    "12345678901234567890.0",
    '{"a":[1,{"b":0.1000000000000000055}]}',
  ]) {
    assert.throws(
      () => parseExactJson(text, "f.json"),
      (err) =>
        err instanceof Failure &&
        /^f\.json holds a number JavaScript cannot hold exactly: \S+$/.test(
          err.message,
        ),
      text,
    );
  }
});

test("parseExactJson reads a literal with a long run of zeros inside it in linear time", () => {
  const started = Date.now();
  for (const text of [
    `1${"0".repeat(200000)}1`,
    `0.${"0".repeat(200000)}1`,
    `1${"0".repeat(200000)}`,
  ]) {
    const outcome = (() => {
      try {
        parseExactJson(text, "f.json");
        return "passed";
      } catch (err) {
        return err instanceof Failure ? "refused" : String(err);
      }
    })();
    assert.equal(outcome, "refused");
  }
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("printed folds only white space that holds a line break, drops empty lines and ends each with one newline", () => {
  assert.equal(printed("a  b\nc"), "a  b c\n");
  assert.equal(printed("differs: A  B"), "differs: A  B\n");
  assert.equal(printed("a \t b"), "a \t b\n");
  assert.equal(printed(["a\nb", "", "  ", "c\r\nd"]), "a b\nc d\n");
  assert.equal(printed("a \n \n b"), "a b\n");
  for (const brk of [
    "\r",
    "\n",
    "\v",
    "\f",
    String.fromCharCode(0x85),
    String.fromCharCode(0x2028),
    String.fromCharCode(0x2029),
  ])
    assert.equal(printed(`x${brk}y`), "x y\n", JSON.stringify(brk));
  assert.equal(printed("  x  "), "x\n");
  assert.equal(printed([]), "");
  assert.equal(printed(""), "");
  assert.equal(printed(["", " \n "]), "");
  assert.equal(printed(["x"]), "x\n");
});

test(
  "readDriver folds a path that holds a newline in its not UTF-8 refusal",
  NO_NL,
  () => {
    const repo = path.join(temp("consumer-nl-"), "re\npo");
    fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".milestone-config", "driver.json"),
      Buffer.from([0x7b, 0xff, 0x7d]),
    );
    assert.throws(
      () => readDriver(repo),
      (err) =>
        err instanceof Failure &&
        !/[\r\n]/.test(err.message) &&
        err.message.endsWith("driver.json is not UTF-8"),
    );
  },
);

const SCRIPTS_DIR = path.join(__dirname, "..", "scripts");
const nlRepo = () => path.join(temp("consumer-nl-"), "re\npo");
const BAD_DRIVER = (repo) => {
  fs.mkdirSync(path.join(repo, ".milestone-config"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".milestone-config", "driver.json"), "{");
  return [];
};

for (const [script, lead, prepare] of [
  ["add-permission-rules.js", [], () => []],
  ["emit-ci-workflow.js", [], () => []],
  ["provision-branches.js", [], () => []],
  ["provision-labels.js", [], () => []],
  ["provision-protection.js", [], () => []],
  ["write-config.js", ["driver"], BAD_DRIVER],
  ["write-project-docs.js", ["conventions"], () => []],
]) {
  test(
    `${script} prints one stderr line when the repo folder name holds a newline`,
    NO_NL,
    () => {
      const repo = nlRepo();
      fs.mkdirSync(repo);
      prepare(repo);
      const target = prepare === BAD_DRIVER ? repo : path.join(repo, "absent");
      const stub = createGhStub([]);
      try {
        const res = stub.run(
          process.execPath,
          [path.join(SCRIPTS_DIR, script), ...lead, "--repo", target],
          { env: stub.env(), encoding: "utf8" },
        );
        assert.notEqual(res.status, 0, res.stdout);
        const lines = res.stderr.split("\n");
        assert.equal(lines.length, 2, JSON.stringify(res.stderr));
        assert.equal(lines[1], "");
        assert.ok(lines[0].includes("re po"), lines[0]);
        assert.equal(res.stdout, "");
      } finally {
        stub.dispose();
      }
    },
  );
}

test(
  "write-config prints one stdout line for a repo folder whose name holds a newline",
  NO_NL,
  () => {
    const repo = nlRepo();
    fs.mkdirSync(repo);
    const res = spawnSync(
      process.execPath,
      [path.join(SCRIPTS_DIR, "write-config.js"), "driver", "--repo", repo],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.split("\n").length, 2, JSON.stringify(res.stdout));
    assert.match(res.stdout, /^unchanged [^\n]*re po[^\n]*\n$/);
  },
);

test("parseExactJson names the first unsafe number, and a syntax error is the parser's own", () => {
  assert.throws(
    () => parseExactJson('{"a":9007199254740993,"b":9007199254740995}', "who"),
    /who holds a number JavaScript cannot hold exactly: 9007199254740993$/,
  );
  assert.throws(() => parseExactJson("{nope", "who"), SyntaxError);
});
