"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { repoPool } = require("./helpers/repo.js");
const { spawnSync } = require("node:child_process");

const script = path.resolve(__dirname, "..", "contracts", "runtime-dir.js");
const { runtimeDir } = require("../contracts/runtime-dir.js");
const DAY = 24 * 60 * 60 * 1000;

function withRoot(fn) {
  const root = makeTemp("runtime-dir-test-");
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function run(root, ...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

function age(file, days) {
  const t = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, t, t);
}

function runtime(root) {
  return path.join(root, ".milestone-config", ".runtime");
}

test("creates the folder and the ignore file, prints the absolute path, and a rerun changes nothing", () => {
  withRoot((root) => {
    const first = run(root, "driver");
    const dir = path.join(runtime(root), "driver");
    assert.equal(first.status, 0);
    assert.equal(first.stdout, `${fs.realpathSync(dir)}\n`);
    assert.ok(fs.statSync(dir).isDirectory());
    const ignore = path.join(runtime(root), ".gitignore");
    assert.equal(fs.readFileSync(ignore, "utf8"), "*\n");
    const before = fs.statSync(ignore).mtimeMs;
    const second = run(root, "driver");
    assert.equal(second.status, 0);
    assert.equal(second.stdout, first.stdout);
    assert.equal(fs.statSync(ignore).mtimeMs, before);
  });
});

test("rewrites an ignore file that holds anything else", () => {
  withRoot((root) => {
    fs.mkdirSync(runtime(root), { recursive: true });
    fs.writeFileSync(path.join(runtime(root), ".gitignore"), "other\n");
    run(root, "driver");
    assert.equal(
      fs.readFileSync(path.join(runtime(root), ".gitignore"), "utf8"),
      "*\n",
    );
  });
});

test("removes an entry older than 30 days and keeps one 29 days old", () => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "driver");
    fs.mkdirSync(path.join(dir, "old-dir"), { recursive: true });
    fs.writeFileSync(path.join(dir, "old-dir", "inner.txt"), "x");
    fs.writeFileSync(path.join(dir, "old.txt"), "x");
    fs.writeFileSync(path.join(dir, "fresh.txt"), "x");
    age(path.join(dir, "old-dir", "inner.txt"), 31);
    age(path.join(dir, "old-dir"), 31);
    age(path.join(dir, "old.txt"), 31);
    age(path.join(dir, "fresh.txt"), 29);
    const r = run(root, "driver");
    assert.equal(r.status, 0);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["fresh.txt"]);
  });
});

test(
  "removes a link and leaves its target",
  {
    skip:
      process.platform === "win32" &&
      "creating a symlink needs elevated rights on Windows",
  },
  () => {
    withRoot((root) => {
      const dir = path.join(runtime(root), "driver");
      const target = path.join(root, "target.txt");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target, "x");
      const link = path.join(dir, "link");
      fs.symlinkSync(target, link);
      const t = new Date(Date.now() - 40 * DAY);
      fs.lutimesSync(link, t, t);
      run(root, "driver");
      assert.deepEqual(fs.readdirSync(dir), []);
      assert.ok(fs.existsSync(target));
    });
  },
);

test("a folder with an old mtime and a new file two levels down stays", () => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "driver");
    const deep = path.join(dir, "keep", "a", "b");
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, "new.txt"), "x");
    for (const p of [deep, path.join(dir, "keep", "a"), path.join(dir, "keep")])
      age(p, 40);
    run(root, "driver");
    assert.deepEqual(fs.readdirSync(dir), ["keep"]);
  });
});

test("a folder whose whole tree is old is removed", () => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "driver");
    const deep = path.join(dir, "gone", "a");
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, "old.txt"), "x");
    for (const p of [path.join(deep, "old.txt"), deep, path.join(dir, "gone")])
      age(p, 40);
    run(root, "driver");
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});

test("designer is created and never pruned", () => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "designer");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "set.html"), "x");
    age(path.join(dir, "set.html"), 60);
    const r = run(root, "designer");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, `${fs.realpathSync(dir)}\n`);
    assert.deepEqual(fs.readdirSync(dir), ["set.html"]);
  });
});

test("pruning one name leaves every other name as it was", () => {
  withRoot((root) => {
    const other = path.join(runtime(root), "feeder");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "old.txt"), "x");
    age(path.join(other, "old.txt"), 90);
    run(root, "driver");
    assert.deepEqual(fs.readdirSync(other), ["old.txt"]);
  });
});

test("a folder that cannot be read during the age check, for a reason other than a missing entry, is kept and named on stderr", (t) => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "driver");
    const old = path.join(dir, "old");
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, "a.txt"), "x");
    age(path.join(old, "a.txt"), 40);
    age(old, 40);
    const realReaddir = fs.readdirSync;
    t.mock.method(fs, "readdirSync", (p, ...rest) => {
      if (p === old) {
        throw Object.assign(new Error("EACCES: permission denied"), {
          code: "EACCES",
        });
      }
      return realReaddir(p, ...rest);
    });
    const written = [];
    t.mock.method(process.stderr, "write", (s) => {
      written.push(String(s));
      return true;
    });
    runtimeDir("driver", root);
    assert.equal(written.length, 1);
    assert.match(written[0], /could not remove .*old: EACCES/);
    assert.ok(fs.existsSync(old));
  });
});

test("an entry that vanishes during the age check keeps its folder and prints nothing", (t) => {
  withRoot((root) => {
    const dir = path.join(runtime(root), "driver");
    const old = path.join(dir, "old");
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, "a.txt"), "x");
    age(path.join(old, "a.txt"), 40);
    age(old, 40);
    const realReaddir = fs.readdirSync;
    t.mock.method(fs, "readdirSync", (p, ...rest) => {
      const names = realReaddir(p, ...rest);
      return p === old ? [...names, "ghost"] : names;
    });
    const written = [];
    t.mock.method(process.stderr, "write", (s) => {
      written.push(String(s));
      return true;
    });
    runtimeDir("driver", root);
    assert.deepEqual(written, []);
    assert.ok(fs.existsSync(old));
  });
});

test("a bad name exits 2 with one stderr line, no stdout and nothing created", () => {
  withRoot((root) => {
    for (const args of [[], [""], ["."], [".."], ["a/b"], ["a\\b"]]) {
      const r = run(root, ...args);
      assert.equal(r.status, 2, JSON.stringify(args));
      assert.equal(r.stdout, "");
      assert.equal(r.stderr.trimEnd().split("\n").length, 1);
      assert.ok(r.stderr.trim().length > 0);
    }
    assert.deepEqual(fs.readdirSync(root), []);
  });
});

test(
  "a removal that fails names the entry on stderr, the run continues and exits 0",
  {
    skip:
      process.platform === "win32" &&
      "the failure is forced with POSIX permission bits, which Windows ignores",
  },
  () => {
    withRoot((root) => {
      const dir = path.join(runtime(root), "driver");
      const locked = path.join(dir, "locked");
      fs.mkdirSync(locked, { recursive: true });
      fs.writeFileSync(path.join(locked, "inner.txt"), "x");
      fs.writeFileSync(path.join(dir, "old.txt"), "x");
      age(path.join(dir, "old.txt"), 40);
      age(path.join(locked, "inner.txt"), 40);
      age(locked, 40);
      fs.chmodSync(locked, 0o500);
      try {
        const r = run(root, "driver");
        assert.equal(r.status, 0);
        assert.equal(r.stdout, `${fs.realpathSync(dir)}\n`);
        assert.match(r.stderr, /locked/);
        assert.equal(r.stderr.trimEnd().split("\n").length, 1);
        assert.ok(!fs.existsSync(path.join(dir, "old.txt")));
      } finally {
        fs.chmodSync(locked, 0o700);
      }
    });
  },
);

const linkSkip = {
  skip:
    process.platform === "win32" &&
    "creating a symlink needs elevated rights on Windows",
};

function outsideTarget(root) {
  const target = path.join(root, "outside");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "keep.txt"), "x");
  return target;
}

test("runtimeDir throws on a bad name and creates nothing", () => {
  withRoot((root) => {
    for (const name of ["", ".", "..", "a/b", "a\\b"]) {
      assert.throws(
        () => runtimeDir(name, root),
        undefined,
        JSON.stringify(name),
      );
    }
    assert.deepEqual(fs.readdirSync(root), []);
  });
});

test(
  "a linked .milestone-config throws and leaves the target unchanged",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      fs.symlinkSync(target, path.join(root, ".milestone-config"));
      assert.notEqual(run(root, "driver").status, 0);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);

test(
  "a linked .runtime throws and leaves the target unchanged",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      fs.mkdirSync(path.join(root, ".milestone-config"));
      fs.symlinkSync(target, runtime(root));
      assert.notEqual(run(root, "driver").status, 0);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);

test(
  "a linked name folder throws and its target keeps its old entries",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      age(path.join(target, "keep.txt"), 90);
      fs.mkdirSync(runtime(root), { recursive: true });
      fs.symlinkSync(target, path.join(runtime(root), "driver"));
      assert.notEqual(run(root, "driver").status, 0);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);

test(
  "a linked .gitignore throws and its target is not rewritten",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = path.join(root, "victim.txt");
      fs.writeFileSync(target, "precious\n");
      fs.mkdirSync(runtime(root), { recursive: true });
      fs.symlinkSync(target, path.join(runtime(root), ".gitignore"));
      assert.notEqual(run(root, "driver").status, 0);
      assert.equal(fs.readFileSync(target, "utf8"), "precious\n");
    });
  },
);

// Stands in for another process that creates the entry between the check and the mkdir.
function raceOnce(create, errorOverride) {
  const real = fs.mkdirSync;
  let armed = true;
  fs.mkdirSync = (p, ...rest) => {
    if (armed && path.basename(p) === "driver") {
      armed = false;
      if (errorOverride) throw errorOverride;
      create(p);
      throw Object.assign(new Error("EEXIST: file already exists"), {
        code: "EEXIST",
      });
    }
    return real(p, ...rest);
  };
  return () => {
    fs.mkdirSync = real;
  };
}

test("a folder that appears between the check and the mkdir is accepted", () => {
  withRoot((root) => {
    const restore = raceOnce((p) => fs.mkdirSync(p));
    try {
      assert.equal(
        runtimeDir("driver", root),
        path.join(root, ".milestone-config", ".runtime", "driver"),
      );
    } finally {
      restore();
    }
  });
});

test("a file that appears between the check and the mkdir still throws the existing error", () => {
  withRoot((root) => {
    const restore = raceOnce((p) => fs.writeFileSync(p, "x"));
    try {
      assert.throws(
        () => runtimeDir("driver", root),
        /must be a real folder, not a link or a file/,
      );
    } finally {
      restore();
    }
  });
});

test(
  "a link that appears between the check and the mkdir still throws the existing error",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      const restore = raceOnce((p) => fs.symlinkSync(target, p));
      try {
        assert.throws(
          () => runtimeDir("driver", root),
          /must be a real folder, not a link or a file/,
        );
      } finally {
        restore();
      }
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);

test("an mkdir error other than EEXIST is thrown unchanged", () => {
  withRoot((root) => {
    const boom = Object.assign(new Error("EACCES: permission denied"), {
      code: "EACCES",
    });
    const restore = raceOnce(null, boom);
    try {
      assert.throws(
        () => runtimeDir("driver", root),
        (err) => err === boom,
      );
    } finally {
      restore();
    }
  });
});

test("a name that is not lower-case letters, digits and hyphens from a letter exits 2 and creates nothing", () => {
  withRoot((root) => {
    for (const name of [
      "Designer",
      "designer.",
      "1a",
      "-a",
      "a b",
      "a_b",
      "a.b",
      "dÉsigner",
    ]) {
      const r = run(root, name);
      assert.equal(r.status, 2, name);
      assert.equal(r.stdout, "", name);
      assert.equal(r.stderr.trimEnd().split("\n").length, 1, name);
    }
    assert.deepEqual(fs.readdirSync(root), []);
    assert.throws(() => runtimeDir("Designer", root), /\[a-z\]/);
    for (const name of ["a", "driver", "coherence-reviewer", "a1-b2"]) {
      assert.equal(run(root, name).status, 0, name);
    }
  });
});

function runIn(cwd, ...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
  });
}

test("run from a subfolder of a repo it writes under the repo root, whether .git is a folder or a file", () => {
  for (const marker of ["folder", "file"]) {
    withRoot((root) => {
      if (marker === "folder") fs.mkdirSync(path.join(root, ".git"));
      else fs.writeFileSync(path.join(root, ".git"), "gitdir: elsewhere\n");
      const sub = path.join(root, "a", "b");
      fs.mkdirSync(sub, { recursive: true });
      const r = runIn(sub, "driver");
      const dir = path.join(runtime(root), "driver");
      assert.equal(r.status, 0, marker);
      assert.equal(r.stdout, `${fs.realpathSync(dir)}\n`, marker);
      assert.equal(
        fs.existsSync(path.join(sub, ".milestone-config")),
        false,
        marker,
      );
    });
  }
});

test("run outside any repo it writes under the working directory", () => {
  withRoot((root) => {
    const sub = path.join(root, "sub");
    fs.mkdirSync(sub);
    const r = runIn(sub, "driver");
    assert.equal(r.status, 0);
    assert.equal(
      r.stdout,
      `${fs.realpathSync(path.join(runtime(sub), "driver"))}\n`,
    );
  });
});

test("the nearest .git wins over an outer one", () => {
  withRoot((root) => {
    fs.mkdirSync(path.join(root, ".git"));
    const inner = path.join(root, "inner");
    fs.mkdirSync(path.join(inner, ".git"), { recursive: true });
    const sub = path.join(inner, "x");
    fs.mkdirSync(sub);
    const r = runIn(sub, "driver");
    assert.equal(
      r.stdout,
      `${fs.realpathSync(path.join(runtime(inner), "driver"))}\n`,
    );
  });
});

test("the script never calls process.exit", () => {
  assert.doesNotMatch(fs.readFileSync(script, "utf8"), /process\.exit\(/);
});

test(
  "an old entry that links to an outside folder is removed as a link on the first and second run",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      const dir = path.join(runtime(root), "driver");
      fs.mkdirSync(dir, { recursive: true });
      const link = path.join(dir, "dirlink");
      fs.symlinkSync(target, link);
      const t = new Date(Date.now() - 40 * DAY);
      fs.lutimesSync(link, t, t);
      assert.equal(run(root, "driver").status, 0);
      assert.deepEqual(fs.readdirSync(dir), []);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
      assert.equal(run(root, "driver").status, 0);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);

const repoOf = repoPool();

function track(repo, rel, mode = "100644", sha) {
  const id = sha || repo.git(["hash-object", "-w", "README.md"]).trim();
  repo.git(["update-index", "--add", "--cacheinfo", `${mode},${id},${rel}`]);
}

test("a runtime folder that holds a tracked file throws and writes nothing", () => {
  const repo = repoOf();
  const file = path.join(runtime(repo.root), "coherence", "x.md");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "forged\n");
  repo.git(["add", "-f", ".milestone-config/.runtime/coherence/x.md"]);
  assert.throws(
    () => runtimeDir("coherence", repo.root),
    /\.milestone-config\/\.runtime\/coherence\/x\.md is tracked by git; a runtime folder holds no tracked file/,
  );
  assert.equal(fs.existsSync(path.join(runtime(repo.root), ".gitignore")), false);
});

test(
  "a runtime folder that holds a tracked link throws before the link is read",
  linkSkip,
  () => {
    const repo = repoOf();
    const dir = path.join(runtime(repo.root), "coherence");
    fs.mkdirSync(dir, { recursive: true });
    fs.symlinkSync(path.join(repo.root, "README.md"), path.join(dir, "range.diff"));
    repo.git(["add", "-f", ".milestone-config/.runtime/coherence/range.diff"]);
    assert.throws(
      () => runtimeDir("coherence", repo.root),
      /range\.diff is tracked by git; a runtime folder holds no tracked file/,
    );
  },
);

test("a tracked entry under another letter case of the runtime folder throws", () => {
  const repo = repoOf();
  track(repo, ".Milestone-Config/.RUNTIME/x");
  assert.throws(
    () => runtimeDir("driver", repo.root),
    /\.Milestone-Config\/\.RUNTIME\/x is tracked by git; a runtime folder holds no tracked file/,
  );
});

test("a gitlink at the runtime folder throws", () => {
  const repo = repoOf();
  track(
    repo,
    ".milestone-config/.runtime",
    "160000",
    repo.git(["rev-parse", "HEAD"]).trim(),
  );
  assert.throws(
    () => runtimeDir("driver", repo.root),
    /\.milestone-config\/\.runtime is tracked by git; a runtime folder holds no tracked file/,
  );
});

test("driver.json and a .gitignore tracked beside the runtime folder do not stop it", () => {
  const repo = repoOf();
  const config = path.join(repo.root, ".milestone-config");
  fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, "driver.json"), "{}\n");
  fs.writeFileSync(path.join(config, ".gitignore"), "local\n");
  repo.git(["add", "-f", ".milestone-config/driver.json", ".milestone-config/.gitignore"]);
  const dir = runtimeDir("driver", repo.root);
  assert.equal(dir, path.join(runtime(repo.root), "driver"));
  assert.ok(fs.statSync(dir).isDirectory());
});

test(
  "a link in the folder that is not older than 30 days throws, for designer too, and an old one is still removed",
  linkSkip,
  () => {
    withRoot((root) => {
      const target = outsideTarget(root);
      for (const name of ["driver", "designer"]) {
        const dir = path.join(runtime(root), name);
        fs.mkdirSync(dir, { recursive: true });
        const link = path.join(dir, "range.diff");
        fs.symlinkSync(target, link);
        assert.throws(
          () => runtimeDir(name, root),
          (err) => err.message === `${link} must not be a link`,
          name,
        );
      }
      const dir = path.join(runtime(root), "coherence");
      fs.mkdirSync(dir, { recursive: true });
      const old = path.join(dir, "old");
      fs.symlinkSync(target, old);
      const t = new Date(Date.now() - 40 * DAY);
      fs.lutimesSync(old, t, t);
      assert.equal(runtimeDir("coherence", root), dir);
      assert.deepEqual(fs.readdirSync(dir), []);
      assert.deepEqual(fs.readdirSync(target), ["keep.txt"]);
    });
  },
);
