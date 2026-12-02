"use strict";

const { test, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./temp.js");
const { createGhStub, stubPool, skip } = require("./gh.js");
const { createRepo } = require("./repo.js");

const poolDirs = [];
describe("stubPool", () => {
  const make = stubPool();
  it("makes a stub per call with its own table and keeps each of them until the suite ends", () => {
    const first = make([{ match: ["pr"], stdout: "one" }]);
    const second = make([{ match: ["pr"], stdout: "two" }]);
    assert.notEqual(first.dir, second.dir);
    for (const stub of [first, second]) poolDirs.push(stub.dir);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(first.dir, "table.json"), "utf8"))[0]
        .stdout,
      "one",
    );
    assert.equal(
      JSON.parse(
        fs.readFileSync(path.join(second.dir, "table.json"), "utf8"),
      )[0].stdout,
      "two",
    );
  });
  it("still holds the first test's stubs in the next test", () => {
    assert.equal(poolDirs.length, 2);
    for (const dir of poolDirs) assert.ok(fs.existsSync(dir), dir);
  });
});

test("one after hook of the pool removed every stub it made", () => {
  assert.equal(poolDirs.length, 2);
  for (const dir of poolDirs) assert.equal(fs.existsSync(dir), false, dir);
});

test("env() adds no trailing separator when the base has no PATH or an empty one", () => {
  const stub = createGhStub([]);
  try {
    assert.equal(stub.env({}).PATH, stub.dir);
    assert.equal(stub.env({ PATH: "" }).PATH, stub.dir);
    assert.equal(
      stub.env({ PATH: "/bin" }).PATH,
      [stub.dir, "/bin"].join(path.delimiter),
    );
  } finally {
    stub.dispose();
  }
});

function runGh(stub, args, opts) {
  return stub.run("gh", args, opts);
}

test(
  "a gh call gets the table answer and argv() returns its argv",
  { skip },
  () => {
    const stub = createGhStub([
      {
        match: ["pr", "list"],
        stdout: "table-out\n",
        stderr: "warn\n",
        status: 3,
      },
    ]);
    try {
      const out = runGh(stub, ["pr", "list", "--json", "number"]);
      assert.equal(out.stdout, "table-out\n");
      assert.equal(out.stderr, "warn\n");
      assert.equal(out.status, 3);
      assert.deepEqual(stub.argv(), [["pr", "list", "--json", "number"]]);
    } finally {
      stub.dispose();
    }
  },
);

test("argv() is empty when no child called gh", { skip }, () => {
  const stub = createGhStub([]);
  try {
    assert.deepEqual(stub.argv(), []);
  } finally {
    stub.dispose();
  }
});

test(
  "an unmatched argv exits 99, names the argv on stderr and is recorded",
  { skip },
  () => {
    const stub = createGhStub([{ match: ["pr", "list"], stdout: "x" }]);
    try {
      const out = runGh(stub, ["issue", "view", "5"]);
      assert.equal(out.status, 99);
      assert.match(out.stderr, /\["issue","view","5"\]/);
      assert.deepEqual(stub.argv(), [["issue", "view", "5"]]);
    } finally {
      stub.dispose();
    }
  },
);

test(
  "assertStubFirst throws when another gh precedes the stub on PATH",
  { skip },
  () => {
    const stub = createGhStub([]);
    const other = makeTemp("gh-other-");
    try {
      assert.doesNotThrow(() => stub.assertStubFirst(stub.env()));
      fs.writeFileSync(path.join(other, "gh"), "#!/bin/sh\n", { mode: 0o755 });
      const env = stub.env();
      env.PATH = [other, stub.dir].join(path.delimiter);
      assert.throws(() => stub.assertStubFirst(env), /first gh on PATH/);
    } finally {
      stub.dispose();
      fs.rmSync(other, { recursive: true, force: true });
    }
  },
);

test(
  "run() spawns the child with the stub first and throws, starting nothing, when another gh is first",
  { skip },
  () => {
    const stub = createGhStub([{ match: ["pr"], stdout: "ok\n" }]);
    const other = makeTemp("gh-other-");
    try {
      fs.writeFileSync(path.join(other, "gh"), "#!/bin/sh\necho real\n", {
        mode: 0o755,
      });
      assert.equal(stub.run("gh", ["pr"]).stdout, "ok\n");
      const env = {
        ...process.env,
        PATH: [other, stub.dir].join(path.delimiter),
      };
      assert.throws(() => stub.run("gh", ["pr"], { env }), /first gh on PATH/);
      assert.deepEqual(stub.argv(), [["pr"]]);
    } finally {
      stub.dispose();
      fs.rmSync(other, { recursive: true, force: true });
    }
  },
);

test(
  "an empty PATH entry counts as the working directory of the child",
  { skip },
  () => {
    const stub = createGhStub([]);
    const cwd = makeTemp("gh-cwd-");
    try {
      const env = {
        ...process.env,
        PATH: ["", stub.dir].join(path.delimiter),
      };
      assert.doesNotThrow(() => stub.assertStubFirst(env, cwd));
      fs.writeFileSync(path.join(cwd, "gh"), "#!/bin/sh\n", { mode: 0o755 });
      assert.throws(() => stub.assertStubFirst(env, cwd), /first gh on PATH/);
      assert.throws(() => stub.run("gh", [], { env, cwd }), /first gh on PATH/);
    } finally {
      stub.dispose();
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  },
);

test("a long answer reaches the caller whole with status 0", { skip }, () => {
  const stub = createGhStub([
    { match: ["pr", "list"], stdout: "x".repeat(262144) },
  ]);
  try {
    const out = runGh(stub, ["pr", "list"]);
    assert.equal(out.status, 0);
    assert.equal(out.stdout.length, 262144);
  } finally {
    stub.dispose();
  }
});

test(
  "a relative PATH entry counts as a folder under the working directory",
  { skip },
  () => {
    const stub = createGhStub([]);
    const cwd = makeTemp("gh-relative-");
    try {
      fs.mkdirSync(path.join(cwd, "bin"));
      fs.writeFileSync(path.join(cwd, "bin", "gh"), "#!/bin/sh\n", {
        mode: 0o755,
      });
      const env = {
        ...process.env,
        PATH: ["bin", stub.dir].join(path.delimiter),
      };
      const names = (err) => err.message.includes(path.join(cwd, "bin"));
      assert.throws(() => stub.assertStubFirst(env, cwd), names);
      assert.throws(() => stub.run("gh", [], { env, cwd }), names);
    } finally {
      stub.dispose();
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  },
);

test(
  "calls() holds the stdin of a --input - call and an empty string for any other call",
  { skip },
  () => {
    const stub = createGhStub([{ match: ["api"], stdout: "{}" }]);
    try {
      const put = ["api", "-X", "PUT", "repos/o/r", "--input", "-"];
      runGh(stub, put, { input: '{"a":1}' });
      runGh(stub, ["api", "repos/o/r"], { input: "ignored" });
      runGh(stub, ["api", "repos/o/r", "--input", "body.json"], {
        input: "ignored",
      });
      assert.deepEqual(stub.calls(), [
        { argv: put, stdin: '{"a":1}' },
        { argv: ["api", "repos/o/r"], stdin: "" },
        { argv: ["api", "repos/o/r", "--input", "body.json"], stdin: "" },
      ]);
      assert.deepEqual(
        stub.argv(),
        stub.calls().map((c) => c.argv),
      );
    } finally {
      stub.dispose();
    }
  },
);

test(
  "of two rows with the same match, a first row with once answers one call and the second the rest",
  { skip },
  () => {
    const stub = createGhStub([
      { match: ["api", "x"], once: true, stdout: "first", status: 1 },
      { match: ["api", "x"], stdout: "rest" },
      { match: ["api", "y"], stdout: "other" },
    ]);
    try {
      const first = runGh(stub, ["api", "x"]);
      assert.equal(first.stdout, "first");
      assert.equal(first.status, 1);
      assert.equal(runGh(stub, ["api", "y"]).stdout, "other");
      assert.equal(runGh(stub, ["api", "x"]).stdout, "rest");
      assert.equal(runGh(stub, ["api", "x"]).stdout, "rest");
    } finally {
      stub.dispose();
    }
  },
);

for (const host of [
  "ghe.example.com:8443",
  "a b",
  "",
  "h_t",
  "ghe/x",
  "$(id)",
]) {
  test(
    `a --hostname of ${JSON.stringify(host)} exits 1 naming it, is logged and spends no row`,
    { skip },
    () => {
      const stub = createGhStub([{ match: ["api"], stdout: "ok", once: true }]);
      try {
        const out = runGh(stub, ["api", "x", "--hostname", host]);
        assert.equal(out.status, 1);
        assert.equal(out.stdout, "");
        assert.equal(out.stderr, `gh stub: invalid hostname ${host}\n`);
        assert.deepEqual(stub.argv(), [["api", "x", "--hostname", host]]);
        const next = runGh(stub, ["api", "x", "--hostname", "github.com"]);
        assert.equal(next.stdout, "ok");
        assert.equal(next.status, 0);
      } finally {
        stub.dispose();
      }
    },
  );
}

for (const host of ["ghe.example.com:8443", "a b", "", "h_t", "$(id)"]) {
  test(
    `a --hostname=${JSON.stringify(host)} exits 1 naming it, is logged and spends no row`,
    { skip },
    () => {
      const stub = createGhStub([{ match: ["api"], stdout: "ok", once: true }]);
      try {
        const out = runGh(stub, ["api", "x", `--hostname=${host}`]);
        assert.equal(out.status, 1);
        assert.equal(out.stdout, "");
        assert.equal(out.stderr, `gh stub: invalid hostname ${host}\n`);
        assert.deepEqual(stub.argv(), [["api", "x", `--hostname=${host}`]]);
        const next = runGh(stub, ["api", "x", "--hostname=github.com"]);
        assert.equal(next.stdout, "ok");
        assert.equal(next.status, 0);
      } finally {
        stub.dispose();
      }
    },
  );
}

test(
  "a --hostname that is letters, digits, dots and hyphens reaches the table",
  { skip },
  () => {
    const stub = createGhStub([{ match: ["api"], stdout: "ok" }]);
    try {
      for (const host of ["github.com", "ghe-1.example.com", "10.0.0.1"]) {
        const out = runGh(stub, ["api", "x", "--hostname", host]);
        assert.equal(out.stdout, "ok", host);
        assert.equal(out.status, 0, host);
      }
    } finally {
      stub.dispose();
    }
  },
);

test(
  "env(base) layers the stub on a repo env and keeps its other variables",
  { skip },
  () => {
    const stub = createGhStub([]);
    const repo = createRepo();
    try {
      const env = stub.env(repo.env);
      stub.assertStubFirst(env);
      assert.equal(env.GIT_AUTHOR_NAME, repo.env.GIT_AUTHOR_NAME);
      assert.equal(env.PATH, [stub.dir, repo.env.PATH].join(path.delimiter));
    } finally {
      repo.dispose();
      stub.dispose();
    }
  },
);
