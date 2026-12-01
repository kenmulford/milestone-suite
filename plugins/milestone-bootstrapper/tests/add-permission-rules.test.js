"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { tempPool } = require("../../../tests/helpers/temp.js");
const { cleanEnv, createRepo } = require("../../../tests/helpers/repo.js");
const { copyPlugin } = require("./helpers/plugin.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "add-permission-rules.js");
const RULES = require("../contracts/permission-rules.json");
const TOTAL = RULES.allow.length + RULES.deny.length;
const LINE = ".claude/settings.local.json";
const SETTINGS = path.join(".claude", "settings.local.json");
const NO_LINKS = { skip: process.platform === "win32" };

const temp = tempPool();

// An empty HOME keeps a global ignore file out of the ignore test.
const envDir = temp("apr-env-");
const cwdDir = temp("apr-cwd-");

function scratchEnv() {
  return {
    ...cleanEnv(),
    HOME: envDir,
    USERPROFILE: envDir,
    XDG_CONFIG_HOME: envDir,
  };
}

function git(cwd, args) {
  const out = spawnSync("git", args, {
    cwd,
    env: scratchEnv(),
    encoding: "utf8",
  });
  if (out.error) throw out.error;
  return out;
}

function gitOut(cwd, args) {
  const out = git(cwd, args);
  assert.equal(out.status, 0, `git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout;
}

function newRepo() {
  const dir = temp("apr-repo-");
  gitOut(dir, ["init", "-q", "--initial-branch=main"]);
  return dir;
}

function run(args, { cwd = cwdDir, script = SCRIPT, env = {} } = {}) {
  const out = spawnSync(process.execPath, [script, ...args], {
    cwd,
    env: { ...scratchEnv(), ...env },
    encoding: "utf8",
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

const pluginWith = (rulesText) =>
  copyPlugin(temp("apr-plugin-"), "add-permission-rules.js", {
    "permission-rules.json": rulesText,
  });

function assertAdded(res, count) {
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.equal(res.stdout, `permission rules added: ${count}\n`);
}

function assertFailed(res, mention) {
  assert.notEqual(res.status, 0);
  assert.equal(res.stdout, "");
  assert.match(res.stderr, /^[^\r\n]+\n$/, "one line on stderr");
  assert.ok(
    res.stderr.includes(mention),
    `stderr names ${mention}: ${res.stderr}`,
  );
}

// Every file below dir except .git, byte for byte, plus the clone's exclude file.
function snapshot(dir) {
  const seen = {};
  (function walk(current) {
    for (const name of fs.readdirSync(current).sort()) {
      const full = path.join(current, name);
      const rel = path.relative(dir, full).split(path.sep).join("/");
      if (rel === ".git") continue;
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        seen[rel] = `link:${fs.readlinkSync(full)}`;
      } else if (st.isDirectory()) {
        seen[rel] = "dir";
        walk(full);
      } else {
        seen[rel] = fs.readFileSync(full).toString("latin1");
      }
    }
  })(dir);
  const exclude = path.join(dir, ".git", "info", "exclude");
  seen["exclude"] = fs.existsSync(exclude)
    ? fs.readFileSync(exclude).toString("latin1")
    : null;
  return seen;
}

function excludeOf(repo) {
  return path.join(repo, ".git", "info", "exclude");
}

function writeSettings(repo, text) {
  fs.mkdirSync(path.join(repo, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(repo, SETTINGS), text);
}

function readSettings(repo) {
  return JSON.parse(fs.readFileSync(path.join(repo, SETTINGS), "utf8"));
}

test("the script requires only Node built-ins", () => {
  const source = fs.readFileSync(SCRIPT, "utf8");
  const required = [...source.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)];
  assert.ok(required.length > 0);
  for (const [, name] of required)
    assert.match(name, /^(node:|\.\/consumer\.js$)/);
  assert.match(source, /^"use strict";/);
});

test("with no settings file, a run creates it holding every allow and deny rule", () => {
  const repo = newRepo();
  assertAdded(run(["--repo", repo]), TOTAL);
  const raw = fs.readFileSync(path.join(repo, SETTINGS), "utf8");
  assert.equal(
    raw,
    `${JSON.stringify({ permissions: { allow: RULES.allow, deny: RULES.deny } }, null, 2)}\n`,
  );
});

for (const [name, start, expected] of [
  ["{}", "{}", { permissions: { allow: RULES.allow, deny: RULES.deny } }],
  [
    "no allow or deny array",
    '{"permissions":{}}',
    { permissions: { allow: RULES.allow, deny: RULES.deny } },
  ],
  [
    "no deny array",
    '{"permissions":{"allow":["Bash(ls)"]}}',
    {
      permissions: {
        allow: ["Bash(ls)", ...RULES.allow],
        deny: RULES.deny,
      },
    },
  ],
  [
    "no allow array",
    '{"permissions":{"deny":["Bash(rm *)"]}}',
    {
      permissions: {
        deny: ["Bash(rm *)", ...RULES.deny],
        allow: RULES.allow,
      },
    },
  ],
]) {
  test(`a settings file of ${name} gains the missing keys with the rules`, () => {
    const repo = newRepo();
    writeSettings(repo, start);
    assertAdded(run(["--repo", repo]), TOTAL);
    assert.deepEqual(readSettings(repo), expected);
  });
}

test("other keys and entries are kept unchanged and in order", () => {
  const repo = newRepo();
  const original = {
    model: "sonnet",
    permissions: {
      defaultMode: "acceptEdits",
      allow: ["Bash(ls)", "Bash(pwd)"],
      ask: ["Bash(git push *)"],
      deny: ["Bash(rm *)"],
    },
    env: { A: "1" },
    hooks: {},
  };
  writeSettings(repo, JSON.stringify(original));
  assertAdded(run(["--repo", repo]), TOTAL);
  const result = readSettings(repo);
  assert.deepEqual(Object.keys(result), [
    "model",
    "permissions",
    "env",
    "hooks",
  ]);
  assert.deepEqual(Object.keys(result.permissions), [
    "defaultMode",
    "allow",
    "ask",
    "deny",
  ]);
  assert.deepEqual(result.permissions.allow, [
    "Bash(ls)",
    "Bash(pwd)",
    ...RULES.allow,
  ]);
  assert.deepEqual(result.permissions.deny, ["Bash(rm *)", ...RULES.deny]);
  assert.deepEqual(result.permissions.ask, original.permissions.ask);
  assert.deepEqual(result.env, original.env);
});

test("a settings file holding some of the rules gets only the missing ones, after its own", () => {
  const repo = newRepo();
  writeSettings(
    repo,
    JSON.stringify({
      permissions: {
        allow: [RULES.allow[2], RULES.allow[0]],
        deny: [RULES.deny[1]],
      },
    }),
  );
  assertAdded(run(["--repo", repo]), TOTAL - 3);
  const { permissions } = readSettings(repo);
  assert.deepEqual(permissions.allow, [
    RULES.allow[2],
    RULES.allow[0],
    ...RULES.allow.filter((_, i) => i !== 0 && i !== 2),
  ]);
  assert.deepEqual(permissions.deny, [
    RULES.deny[1],
    ...RULES.deny.filter((_, i) => i !== 1),
  ]);
});

test("a non-string entry and duplicates already in the user's lists are kept", () => {
  const repo = newRepo();
  const own = [1, null, { a: 1 }, "X", "X", RULES.allow[0], RULES.allow[0]];
  writeSettings(
    repo,
    JSON.stringify({ permissions: { allow: own, deny: [false] } }),
  );
  assertAdded(run(["--repo", repo]), TOTAL - 1);
  const { permissions } = readSettings(repo);
  assert.deepEqual(permissions.allow, [...own, ...RULES.allow.slice(1)]);
  assert.deepEqual(permissions.deny, [false, ...RULES.deny]);
});

test("a second run changes nothing and writes no temp file or rename", () => {
  const repo = newRepo();
  assertAdded(run(["--repo", repo]), TOTAL);
  const file = path.join(repo, SETTINGS);
  const before = snapshot(repo);
  const stat = fs.statSync(file);
  assertAdded(run(["--repo", repo]), 0);
  const after = fs.statSync(file);
  assert.deepEqual(snapshot(repo), before);
  assert.equal(after.ino, stat.ino);
  assert.equal(after.mtimeMs, stat.mtimeMs);
});

test("a file with a BOM and CRLF is read, rewritten as LF with no BOM, and left alone when complete", () => {
  const repo = newRepo();
  const crlf = (value) =>
    `\uFEFF${JSON.stringify(value, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  writeSettings(
    repo,
    crlf({ model: "sonnet", permissions: { allow: ["Bash(ls)"] } }),
  );
  assertAdded(run(["--repo", repo]), TOTAL);
  const raw = fs.readFileSync(path.join(repo, SETTINGS), "utf8");
  assert.notEqual(raw.charCodeAt(0), 0xfeff);
  assert.ok(!raw.includes("\r"));
  const result = JSON.parse(raw);
  assert.equal(result.model, "sonnet");
  assert.deepEqual(result.permissions.allow, ["Bash(ls)", ...RULES.allow]);

  writeSettings(repo, crlf(result));
  const bytes = snapshot(repo);
  assertAdded(run(["--repo", repo]), 0);
  assert.deepEqual(snapshot(repo), bytes);
});

test("a path git does not ignore is appended to info/exclude as one line", () => {
  const repo = newRepo();
  const before = fs.readFileSync(excludeOf(repo), "utf8");
  assert.ok(before.endsWith("\n"));
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.equal(fs.readFileSync(excludeOf(repo), "utf8"), `${before}${LINE}\n`);
});

test("an ignored path leaves info/exclude unchanged", () => {
  const repo = newRepo();
  fs.writeFileSync(path.join(repo, ".gitignore"), `${LINE}\n`);
  const before = fs.readFileSync(excludeOf(repo));
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.deepEqual(fs.readFileSync(excludeOf(repo)), before);
});

test("a missing info/exclude is created holding the line", () => {
  const repo = newRepo();
  fs.rmSync(path.join(repo, ".git", "info"), { recursive: true, force: true });
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.equal(fs.readFileSync(excludeOf(repo), "utf8"), `${LINE}\n`);
});

test("an info/exclude without a final newline gets the line on its own line", () => {
  const repo = newRepo();
  fs.writeFileSync(excludeOf(repo), "# keep");
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.equal(fs.readFileSync(excludeOf(repo), "utf8"), `# keep\n${LINE}\n`);
});

test("an info/exclude with CRLF keeps its bytes and gets a CRLF line git honors", () => {
  const repo = newRepo();
  const start = "# keep\r\n*.log\r\n";
  fs.writeFileSync(excludeOf(repo), start);
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.equal(fs.readFileSync(excludeOf(repo), "utf8"), `${start}${LINE}\r\n`);
  assert.equal(git(repo, ["check-ignore", "-q", "--no-index", LINE]).status, 0);
});

test("from a linked worktree the line lands in the shared info/exclude", () => {
  const repo = createRepo();
  try {
    assertAdded(run(["--repo", repo.worktree]), TOTAL);
    const shared = path.resolve(
      repo.worktree,
      gitOut(repo.worktree, ["rev-parse", "--git-path", "info/exclude"]).trim(),
    );
    assert.equal(
      fs.realpathSync(shared),
      fs.realpathSync(excludeOf(repo.root)),
    );
    assert.ok(fs.readFileSync(shared, "utf8").split("\n").includes(LINE));
    assert.ok(fs.existsSync(path.join(repo.worktree, SETTINGS)));
    assert.ok(!fs.existsSync(path.join(repo.root, ".claude")));
  } finally {
    repo.dispose();
  }
});

test("a settings file tracked by git gets the exclude line once over two runs", () => {
  const repo = newRepo();
  writeSettings(repo, '{\n  "x": 1\n}\n');
  gitOut(repo, ["add", LINE]);
  assertAdded(run(["--repo", repo]), TOTAL);
  const once = fs.readFileSync(excludeOf(repo), "utf8");
  assert.equal(once.split("\n").filter((l) => l === LINE).length, 1);
  const before = snapshot(repo);
  assertAdded(run(["--repo", repo]), 0);
  assert.deepEqual(snapshot(repo), before);
  assert.equal(gitOut(repo, ["ls-files", LINE]).trim(), LINE);
});

test("a process working directory other than --repo changes nothing there", () => {
  const repo = newRepo();
  const elsewhere = temp("apr-elsewhere-");
  assertAdded(run(["--repo", repo], { cwd: elsewhere }), TOTAL);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.ok(fs.existsSync(path.join(repo, SETTINGS)));
});

test("--repo defaults to the current directory", () => {
  const repo = newRepo();
  assertAdded(run([], { cwd: repo }), TOTAL);
  assert.ok(fs.existsSync(path.join(repo, SETTINGS)));
});

test(
  "a settings file that is a link to a file inside the repo fails with one line and writes nothing",
  NO_LINKS,
  () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.writeFileSync(path.join(repo, ".claude", "settings.json"), '{"k":1}');
    fs.symlinkSync("settings.json", path.join(repo, SETTINGS));
    const before = snapshot(repo);
    assertFailed(run(["--repo", repo]), SETTINGS);
    assert.deepEqual(snapshot(repo), before);
  },
);

test(
  "a settings file that is a link to a file outside the repo fails with one line and writes nothing",
  NO_LINKS,
  () => {
    const repo = newRepo();
    const targetDir = temp("apr-target-");
    fs.writeFileSync(path.join(targetDir, "real.json"), '{"k":1}');
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.symlinkSync(
      path.join(targetDir, "real.json"),
      path.join(repo, SETTINGS),
    );
    const before = snapshot(repo);
    const targetBefore = snapshot(targetDir);
    assertFailed(run(["--repo", repo]), SETTINGS);
    assert.deepEqual(snapshot(repo), before);
    assert.deepEqual(snapshot(targetDir), targetBefore);
  },
);

test(
  "a dangling settings link fails with one line and creates nothing",
  NO_LINKS,
  () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.symlinkSync(path.join(repo, "nowhere"), path.join(repo, SETTINGS));
    const before = snapshot(repo);
    assertFailed(run(["--repo", repo]), SETTINGS);
    assert.deepEqual(snapshot(repo), before);
    assert.ok(!fs.existsSync(path.join(repo, "nowhere")));
  },
);

test(
  "a settings link to a file outside the repo is refused as a link to replace, not as leading outside",
  NO_LINKS,
  () => {
    const repo = newRepo();
    const targetDir = temp("apr-target-");
    fs.writeFileSync(path.join(targetDir, "real.json"), '{"k":1}');
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.symlinkSync(
      path.join(targetDir, "real.json"),
      path.join(repo, SETTINGS),
    );
    assertFailed(run(["--repo", repo]), "is a link; replace it with a file");
  },
);

test(
  "a dangling settings link is refused as a link to replace, not as pointing nowhere",
  NO_LINKS,
  () => {
    const repo = newRepo();
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.symlinkSync(path.join(repo, "nowhere"), path.join(repo, SETTINGS));
    assertFailed(run(["--repo", repo]), "is a link; replace it with a file");
  },
);

for (const withFile of [true, false]) {
  test(
    `a .claude link leading outside the repo fails with one line and writes nothing outside (settings file ${withFile ? "present" : "absent"})`,
    NO_LINKS,
    () => {
      const repo = newRepo();
      const targetDir = temp("apr-claude-target-");
      if (withFile) {
        fs.writeFileSync(path.join(targetDir, "settings.local.json"), "{}");
      }
      fs.symlinkSync(targetDir, path.join(repo, ".claude"), "dir");
      const before = snapshot(repo);
      const targetBefore = snapshot(targetDir);
      assertFailed(run(["--repo", repo]), ".claude");
      assert.deepEqual(snapshot(repo), before);
      assert.deepEqual(snapshot(targetDir), targetBefore);
    },
  );
}

for (const bits of [0o600, 0o664]) {
  test(
    `mode ${bits.toString(8)} of an existing settings file is kept on rewrite`,
    NO_LINKS,
    () => {
      const repo = newRepo();
      writeSettings(repo, '{"k":1}');
      const file = path.join(repo, SETTINGS);
      fs.chmodSync(file, bits);
      assertAdded(run(["--repo", repo]), TOTAL);
      assert.equal(fs.statSync(file).mode & 0o777, bits);
      assert.equal(readSettings(repo).k, 1);
    },
  );
}

for (const [name, text] of [
  ["not valid JSON", "{nope"],
  ["empty", ""],
  ["null", "null"],
  ["an array", "[]"],
  ["permissions as a string", '{"permissions":"x"}'],
  ["permissions as null", '{"permissions":null}'],
  ["permissions as an array", '{"permissions":[]}'],
  ["allow as an object", '{"permissions":{"allow":{}}}'],
  ["deny as a string", '{"permissions":{"deny":"x"}}'],
]) {
  test(`a settings file that is ${name} fails with one line and changes nothing`, () => {
    const repo = newRepo();
    writeSettings(repo, text);
    const before = snapshot(repo);
    assertFailed(run(["--repo", repo]), "settings.local.json");
    assert.deepEqual(snapshot(repo), before);
  });
}

test(".claude as a file fails with one line, no temp file and no exclude change", () => {
  const repo = newRepo();
  fs.writeFileSync(path.join(repo, ".claude"), "not a folder");
  const before = snapshot(repo);
  assertFailed(run(["--repo", repo]), ".claude");
  assert.deepEqual(snapshot(repo), before);
});

for (const [name, rulesText] of [
  ["missing", null],
  ["unparsable", "{"],
  ["an array", "[]"],
  ["holding an allow that is not an array", '{"allow":"x","deny":[]}'],
  [
    "holding an allow entry that is not a string",
    '{"allow":["ok",1],"deny":[]}',
  ],
  ["holding a deny entry that is not a string", '{"allow":[],"deny":[null]}'],
]) {
  test(`a permission-rules.json copy that is ${name} fails with one line and writes nothing`, () => {
    const script = pluginWith(rulesText);
    const repo = newRepo();
    const before = snapshot(repo);
    assertFailed(run(["--repo", repo], { script }), "permission-rules.json");
    assert.deepEqual(snapshot(repo), before);
  });
}

test("the rules come from the copy beside the script", () => {
  const script = pluginWith('{"allow":["A","B"],"deny":["C"]}');
  const repo = newRepo();
  assertAdded(run(["--repo", repo], { script }), 3);
  assert.deepEqual(readSettings(repo), {
    permissions: { allow: ["A", "B"], deny: ["C"] },
  });
});

test("a --repo that does not exist fails with one line", () => {
  const missing = path.join(cwdDir, "nope");
  assertFailed(run(["--repo", missing]), "nope");
  assert.ok(!fs.existsSync(missing));
});

test("a --repo that is a file fails with one line", () => {
  const file = path.join(temp("apr-file-"), "a.txt");
  fs.writeFileSync(file, "x");
  assertFailed(run(["--repo", file]), "a.txt");
});

test("a --repo that is a subfolder of the work tree names the top level and writes nothing", () => {
  const repo = newRepo();
  const sub = path.join(repo, "sub");
  fs.mkdirSync(sub);
  const before = snapshot(repo);
  assertFailed(run(["--repo", sub]), repo);
  assert.deepEqual(snapshot(repo), before);
});

test("a --repo that is not a git work tree fails with one line and writes nothing", () => {
  const dir = temp("apr-plain-");
  assertFailed(run(["--repo", dir]), "not a git work tree");
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a bare repo fails with one line and writes nothing", () => {
  const bare = temp("apr-bare-");
  gitOut(bare, ["init", "-q", "--bare", "--initial-branch=main"]);
  const before = snapshot(bare);
  assertFailed(run(["--repo", bare]), "not a git work tree");
  assert.deepEqual(snapshot(bare), before);
});

test("an unknown argument or a --repo without a value prints usage and exits 2", () => {
  for (const args of [["--nope"], ["--repo"]]) {
    const res = run(args);
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /^usage: [^\r\n]+\n$/);
  }
});

test("the committed .claude/settings.json stays byte-identical when present", () => {
  const repo = newRepo();
  fs.mkdirSync(path.join(repo, ".claude"));
  const committed = path.join(repo, ".claude", "settings.json");
  const bytes = Buffer.from('{"permissions":{"allow":["x"]}}\r\n');
  fs.writeFileSync(committed, bytes);
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.deepEqual(fs.readFileSync(committed), bytes);
});

test("the committed .claude/settings.json stays absent when absent", () => {
  const repo = newRepo();
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.ok(!fs.existsSync(path.join(repo, ".claude", "settings.json")));
});

const NOT_IGNORED_LINE =
  "not ignored: a later ignore rule re-includes .claude/settings.local.json\n";

test("a line already in info/exclude that git still does not honor leaves it byte-identical and prints the not ignored line", () => {
  for (const eol of ["\n", "\r\n"]) {
    for (const pad of ["", "  "]) {
      const repo = newRepo();
      fs.writeFileSync(
        path.join(repo, ".gitignore"),
        `.claude/*${eol}!${LINE}${eol}`,
      );
      const first = run(["--repo", repo]);
      assert.equal(first.status, 0, first.stderr);
      assert.equal(
        first.stdout,
        `permission rules added: ${TOTAL}\n${NOT_IGNORED_LINE}`,
      );
      const once = fs.readFileSync(excludeOf(repo));
      assert.ok(once.toString("utf8").includes(LINE));
      fs.writeFileSync(
        excludeOf(repo),
        `${once.toString("utf8").replace(/\r?\n$/, "")}${pad}${eol}`,
      );
      const stamped = fs.readFileSync(excludeOf(repo));
      const res = run(["--repo", repo]);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stderr, "");
      assert.equal(
        res.stdout,
        `permission rules added: 0\n${NOT_IGNORED_LINE}`,
      );
      assert.deepEqual(fs.readFileSync(excludeOf(repo)), stamped);
    }
  }
});

test("the exclude line is found in a CRLF info/exclude with the line first", () => {
  const repo = newRepo();
  fs.writeFileSync(path.join(repo, ".gitignore"), `.claude/*\n!${LINE}\n`);
  fs.writeFileSync(excludeOf(repo), `${LINE}\r\n# x\r\n`);
  const before = fs.readFileSync(excludeOf(repo));
  const res = run(["--repo", repo]);
  assert.equal(
    res.stdout,
    `permission rules added: ${TOTAL}\n${NOT_IGNORED_LINE}`,
  );
  assert.deepEqual(fs.readFileSync(excludeOf(repo)), before);
});

test("the first run on a plain repo appends the line and prints no not ignored line", () => {
  const repo = newRepo();
  assertAdded(run(["--repo", repo]), TOTAL);
  assert.equal(
    fs
      .readFileSync(excludeOf(repo), "utf8")
      .split("\n")
      .filter((l) => l === LINE).length,
    1,
  );
});

test("the first run on a repo whose later rule re-includes the file appends the line once and prints the not ignored line", () => {
  const repo = newRepo();
  fs.writeFileSync(path.join(repo, ".gitignore"), `.claude/*\n!${LINE}\n`);
  const res = run(["--repo", repo]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr, "");
  assert.equal(
    res.stdout,
    `permission rules added: ${TOTAL}\n${NOT_IGNORED_LINE}`,
  );
  assert.equal(
    fs
      .readFileSync(excludeOf(repo), "utf8")
      .split("\n")
      .filter((l) => l === LINE).length,
    1,
  );
  assert.ok(fs.existsSync(path.join(repo, SETTINGS)));
});

test("a line ending in a tab in info/exclude is not the line, so the line is appended and git ignores the file", () => {
  const repo = newRepo();
  fs.appendFileSync(excludeOf(repo), `${LINE}\t\n`);
  assertAdded(run(["--repo", repo]), TOTAL);
  const lines = fs.readFileSync(excludeOf(repo), "utf8").split("\n");
  assert.equal(lines.filter((l) => l === LINE).length, 1);
  assert.equal(lines.filter((l) => l === `${LINE}\t`).length, 1);
  assert.equal(
    gitOut(repo, ["check-ignore", "--no-index", SETTINGS]).trim(),
    SETTINGS,
  );
});

test(
  "a second check-ignore that fails is one line, with the exclude line in and no settings file written",
  { skip: process.platform === "win32" && "needs a POSIX sh stub" },
  () => {
    const repo = newRepo();
    const bin = temp("apr-bin-");
    const count = path.join(bin, "count");
    // A PATH folder named shim or shims holds a wrapper that looks git up on PATH again, which would find this stub.
    const realGit = scratchEnv()
      .PATH.split(path.delimiter)
      .filter((dir) => dir !== "" && !/shims?$/i.test(dir))
      .map((dir) => path.join(dir, "git"))
      .find((candidate) => fs.existsSync(candidate));
    assert.ok(realGit, "a real git on PATH");
    fs.writeFileSync(
      path.join(bin, "git"),
      [
        "#!/bin/sh",
        'if [ "$1" = check-ignore ]; then',
        `  n=$(cat '${count}' 2>/dev/null || echo 0)`,
        "  n=$((n + 1))",
        `  echo $n > '${count}'`,
        '  if [ "$n" -ge 2 ]; then echo "fatal: second check broke" >&2; exit 128; fi',
        "  exit 1",
        "fi",
        `exec '${realGit}' "$@"`,
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const res = run(["--repo", repo], {
      env: { PATH: `${bin}${path.delimiter}${scratchEnv().PATH}` },
    });
    assertFailed(res, "git check-ignore failed");
    assert.match(res.stderr, /second check broke/);
    assert.ok(!fs.existsSync(path.join(repo, SETTINGS)));
    assert.ok(fs.readFileSync(excludeOf(repo), "utf8").includes(LINE));
  },
);

for (const [label, make] of [
  ["top level", (n) => `{"a": ${n}}`],
  ["nested", (n) => `{"a": {"b": ${n}}}`],
  ["array element", (n) => `{"a": [1, ${n}]}`],
]) {
  test(`a settings file holding an unsafe integer (${label}) fails with one line naming the number and changes nothing`, () => {
    const repo = newRepo();
    writeSettings(repo, make("9007199254740993"));
    const before = snapshot(repo);
    const exclude = fs.readFileSync(excludeOf(repo));
    const res = run(["--repo", repo]);
    assertFailed(res, "settings.local.json");
    assert.match(
      res.stderr,
      /holds a number JavaScript cannot hold exactly: 9007199254740993/,
    );
    assert.deepEqual(snapshot(repo), before);
    assert.deepEqual(fs.readFileSync(excludeOf(repo)), exclude);
  });
}

test("1e3, 1.0 and -0 in a settings file pass", () => {
  const repo = newRepo();
  writeSettings(repo, '{"a": 1e3, "b": 1.0, "c": -0, "d": 9007199254740991}');
  assertAdded(run(["--repo", repo]), TOTAL);
});

test("a settings file that is not UTF-8 fails with one line naming the file and changes nothing", () => {
  const repo = newRepo();
  writeSettings(repo, Buffer.from([0x7b, 0x22, 0xc3, 0x28, 0x22, 0x7d]));
  const before = snapshot(repo);
  const res = run(["--repo", repo]);
  assertFailed(res, "settings.local.json");
  assert.match(res.stderr, /not UTF-8/);
  assert.deepEqual(snapshot(repo), before);
});

test("a permission-rules.json copy that cannot be read says `cannot read <file>: <reason>`", () => {
  for (const rulesText of [null, "{", Buffer.from([0x7b, 0xff, 0x7d])]) {
    const script = pluginWith(rulesText);
    const repo = newRepo();
    const res = run(["--repo", repo], { script });
    assertFailed(res, "permission-rules.json");
    assert.match(
      res.stderr,
      /^cannot read [^\r\n]*permission-rules\.json: [^\r\n]+\n$/,
    );
  }
});

test("a flag given twice, an empty value and a value led by -- are usage errors", () => {
  const repo = newRepo();
  for (const args of [
    ["--repo", repo, "--repo", repo],
    ["--repo", ""],
    ["--repo", "--nope"],
  ]) {
    const res = run(args);
    assert.equal(res.status, 2, args.join(" "));
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /^usage: [^\r\n]+\n$/);
  }
  assert.ok(!fs.existsSync(path.join(repo, ".claude")));
});

test(
  "an error prints on one line even when the repo path holds a newline",
  NO_LINKS,
  () => {
    const dir = path.join(temp("apr-nl-"), "re\npo");
    fs.mkdirSync(dir);
    const res = run(["--repo", dir]);
    assert.notEqual(res.status, 0);
    assert.equal(res.stderr.trimEnd().split("\n").length, 1);
  },
);
