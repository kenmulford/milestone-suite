"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, cleanEnv, isolateGit } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");
const { install, gitEntry, envLines, parseGitVersion, supportsConfigHooks } = require("../../hooks/guard/install.js");
const support = require("./support.js");

isolateGit();

const { PLUGIN, HOOKS, slashed, PATH_LINE } = support;
const POSIX = { skip: process.platform === "win32" && "needs a POSIX shell, a link or a mode bit" };

const temp = tempPool();
const newRepo = repoPool();

// A plugin folder with a small hooks/ tree and the reader under scripts/, as install copies from.
function fakePlugin() {
  const root = temp("guard-install-plugin-");
  fs.mkdirSync(path.join(root, "hooks", "guard"), { recursive: true });
  fs.mkdirSync(path.join(root, "hooks", "shim"));
  fs.mkdirSync(path.join(root, "scripts"));
  fs.writeFileSync(path.join(root, "scripts", "read-config.js"), "// reader\n");
  fs.writeFileSync(path.join(root, "hooks", "guard.js"), "// guard\n");
  fs.chmodSync(path.join(root, "hooks", "guard.js"), 0o755);
  fs.writeFileSync(path.join(root, "hooks", "guard", "mode.js"), "// mode\n");
  fs.writeFileSync(path.join(root, "hooks", "shim", "gh"), "#!/bin/sh\necho \"shim:$*\"\n");
  fs.chmodSync(path.join(root, "hooks", "shim", "gh"), 0o755);
  return { root, hooks: path.join(root, "hooks") };
}

function run(options) {
  const said = [];
  install({ say: (line) => said.push(line), gitVersion: "2.54.0", ...options });
  return said;
}

const configValues = (dir, key) => {
  const r = spawnSync("git", ["config", "--local", "--get-all", key], { cwd: dir, env: cleanEnv(), encoding: "utf8" });
  return r.stdout.split("\n").filter(Boolean);
};

test("parseGitVersion and supportsConfigHooks read the version text of git", () => {
  assert.deepEqual(parseGitVersion("git version 2.54.0 (Apple Git-157)"), [2, 54]);
  assert.deepEqual(parseGitVersion("2.53.1.windows.1"), [2, 53]);
  assert.equal(parseGitVersion("none"), null);
  for (const [v, want] of [["2.54.0", true], ["2.54", true], ["3.0.1", true], ["2.53.9", false], ["1.99.0", false], ["", false], ["junk", false]]) {
    assert.equal(supportsConfigHooks(v), want, v);
  }
});

test("install copies hooks/ and read-config.js over older files, and a file executable in hooks/ is executable in the copy", POSIX, () => {
  const { hooks } = fakePlugin();
  const data = temp("guard-install-data-");
  fs.mkdirSync(path.join(data, "guard"));
  fs.writeFileSync(path.join(data, "guard.js"), "// old\n");
  fs.writeFileSync(path.join(data, "read-config.js"), "// old\n");
  fs.writeFileSync(path.join(data, "guard", "mode.js"), "// old\n");
  fs.chmodSync(path.join(data, "guard.js"), 0o444);
  run({ dir: temp("guard-nogit-"), data, source: hooks });
  assert.equal(fs.readFileSync(path.join(data, "guard.js"), "utf8"), "// guard\n");
  assert.equal(fs.readFileSync(path.join(data, "guard", "mode.js"), "utf8"), "// mode\n");
  assert.equal(fs.readFileSync(path.join(data, "read-config.js"), "utf8"), "// reader\n");
  assert.ok(fs.statSync(path.join(data, "guard.js")).mode & 0o111, "guard.js lost its execute bit");
  assert.ok(fs.statSync(path.join(data, "shim", "gh")).mode & 0o111, "shim/gh lost its execute bit");
  assert.equal(fs.statSync(path.join(data, "guard", "mode.js")).mode & 0o111, 0);
});

test("install never follows a link in the data folder or in hooks/", POSIX, () => {
  const { root, hooks } = fakePlugin();
  const outside = temp("guard-outside-");
  for (const name of ["guard.js", "read-config.js"]) fs.writeFileSync(path.join(outside, name), "outside\n");
  fs.mkdirSync(path.join(outside, "dir"));
  fs.writeFileSync(path.join(outside, "dir", "mode.js"), "outside\n");
  fs.symlinkSync(path.join(outside, "dir"), path.join(root, "hooks", "linked-dir"));
  fs.symlinkSync(path.join(outside, "guard.js"), path.join(root, "hooks", "linked-file.js"));
  const data = temp("guard-install-data-");
  fs.symlinkSync(path.join(outside, "guard.js"), path.join(data, "guard.js"));
  fs.symlinkSync(path.join(outside, "read-config.js"), path.join(data, "read-config.js"));
  fs.symlinkSync(path.join(outside, "dir"), path.join(data, "guard"));
  run({ dir: temp("guard-nogit-"), data, source: hooks });
  assert.equal(fs.readFileSync(path.join(outside, "guard.js"), "utf8"), "outside\n");
  assert.equal(fs.readFileSync(path.join(outside, "read-config.js"), "utf8"), "outside\n");
  assert.equal(fs.readFileSync(path.join(outside, "dir", "mode.js"), "utf8"), "outside\n");
  for (const name of ["guard.js", "read-config.js", "guard"]) {
    assert.equal(fs.lstatSync(path.join(data, name)).isSymbolicLink(), false, name);
  }
  assert.equal(fs.readFileSync(path.join(data, "guard", "mode.js"), "utf8"), "// mode\n");
  assert.equal(fs.existsSync(path.join(data, "linked-dir")), false);
  assert.equal(fs.existsSync(path.join(data, "linked-file.js")), false);
});

test("install writes milestone-guard.root in a checkout that is not a linked worktree, on old git too, and writes none from a linked worktree", () => {
  const { hooks } = fakePlugin();
  const topOf = (dir) =>
    spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env: cleanEnv(), encoding: "utf8" }).stdout.trim();
  for (const gitVersion of ["2.54.0", "2.40.0"]) {
    const repo = newRepo();
    run({ dir: repo.root, data: temp("guard-install-data-"), source: hooks, gitVersion });
    assert.deepEqual(configValues(repo.root, "milestone-guard.root"), [topOf(repo.root)], gitVersion);
    run({ dir: repo.root, data: temp("guard-install-data-"), source: hooks, gitVersion });
    assert.deepEqual(configValues(repo.root, "milestone-guard.root"), [topOf(repo.root)], gitVersion);
  }
  const linked = newRepo();
  run({ dir: linked.worktree, data: temp("guard-install-data-"), source: hooks });
  assert.deepEqual(configValues(linked.root, "milestone-guard.root"), []);
  const base = temp("guard-install-sep-");
  const work = path.join(base, "work");
  fs.mkdirSync(work);
  spawnSync("git", ["init", "--initial-branch=main", `--separate-git-dir=${path.join(base, "sep.git")}`], { cwd: work, env: cleanEnv() });
  run({ dir: work, data: temp("guard-install-data-"), source: hooks });
  assert.deepEqual(configValues(work, "milestone-guard.root"), [topOf(work)]);
});

test("install in a folder outside git writes no git config and does not throw", () => {
  const { hooks } = fakePlugin();
  const dir = temp("guard-nogit-");
  const said = run({ dir, data: temp("guard-install-data-"), source: hooks });
  assert.deepEqual(said, []);
});

test("on git 2.54 or later, install sets the event and the command once, and a second run leaves one value of each", () => {
  const { hooks } = fakePlugin();
  const repo = newRepo();
  const data = temp("guard-install-data-");
  for (let i = 0; i < 2; i++) run({ dir: repo.root, data, source: hooks, gitVersion: "git version 2.54.0" });
  assert.deepEqual(configValues(repo.root, "hook.milestone-guard.event"), ["pre-push"]);
  assert.deepEqual(configValues(repo.root, "hook.milestone-guard.command"), [gitEntry(data)]);
  assert.equal(fs.existsSync(path.join(repo.root, ".git", "hooks", "pre-push")), false);
});

test("on git older than 2.54, an untracked hooks folder with no pre-push gets an executable file, and a second run prints nothing", () => {
  const { hooks } = fakePlugin();
  const repo = newRepo();
  const data = temp("guard-install-data-");
  const file = path.join(repo.root, ".git", "hooks", "pre-push");
  assert.deepEqual(run({ dir: repo.root, data, source: hooks, gitVersion: "2.53.0" }), []);
  assert.equal(fs.readFileSync(file, "utf8"), `#!/bin/sh\n${gitEntry(data)}\n`);
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o755);
  assert.deepEqual(run({ dir: repo.root, data, source: hooks, gitVersion: "2.53.0" }), []);
  assert.deepEqual(configValues(repo.root, "hook.milestone-guard.command"), []);
});

test("on git older than 2.54, a different pre-push and a tracked folder are left unchanged with one printed line", () => {
  const { hooks } = fakePlugin();
  const repo = newRepo();
  const data = temp("guard-install-data-");
  const file = path.join(repo.root, ".git", "hooks", "pre-push");
  fs.writeFileSync(file, "#!/bin/sh\necho mine\n");
  const folder = path.join(repo.root, ".git", "hooks");
  const line = `milestone-driver: the push guard is not installed because git is older than 2.54 and '${folder}' already holds a pre-push hook or is tracked.`;
  assert.deepEqual(run({ dir: repo.root, data, source: hooks, gitVersion: "2.0.0" }), [line]);
  assert.equal(fs.readFileSync(file, "utf8"), "#!/bin/sh\necho mine\n");

  const tracked = path.join(repo.root, "tracked-hooks");
  fs.mkdirSync(tracked);
  fs.writeFileSync(path.join(tracked, "pre-commit"), "#!/bin/sh\n");
  repo.git(["add", "tracked-hooks"]);
  repo.git(["commit", "-m", "hooks"]);
  repo.git(["config", "core.hooksPath", "tracked-hooks"]);
  assert.deepEqual(
    run({ dir: repo.root, data, source: hooks, gitVersion: "2.0.0" }),
    [line.replace(folder, tracked)],
  );
  assert.equal(fs.existsSync(path.join(tracked, "pre-push")), false);

  const loose = path.join(repo.root, "loose-hooks");
  fs.mkdirSync(loose);
  repo.git(["config", "core.hooksPath", "loose-hooks"]);
  assert.deepEqual(run({ dir: repo.root, data, source: hooks, gitVersion: "2.0.0" }), []);
  assert.equal(fs.existsSync(path.join(loose, "pre-push")), true);
});

test("on git older than 2.54, a repo reached through a link still sees its tracked hooks folder as tracked", POSIX, () => {
  const { hooks } = fakePlugin();
  const repo = newRepo();
  const link = path.join(temp("guard-link-"), "link");
  fs.symlinkSync(repo.root, link);
  const tracked = path.join(repo.root, "tracked-hooks");
  fs.mkdirSync(tracked);
  fs.writeFileSync(path.join(tracked, "pre-commit"), "#!/bin/sh\n");
  repo.git(["add", "tracked-hooks"]);
  repo.git(["commit", "-m", "hooks"]);
  repo.git(["config", "core.hooksPath", "tracked-hooks"]);
  const said = run({ dir: link, data: temp("guard-install-data-"), source: hooks, gitVersion: "2.0.0" });
  assert.equal(fs.existsSync(path.join(tracked, "pre-push")), false);
  assert.deepEqual(said, [
    `milestone-driver: the push guard is not installed because git is older than 2.54 and '${tracked}' already holds a pre-push hook or is tracked.`,
  ]);
});

const GH_LINES = (data) => `unalias gh 2>/dev/null || true\nfunction gh { "${slashed(data)}/shim/gh" "$@"; }\n`;

test("install appends the three env lines once per file, only when shim/gh exists", () => {
  const { hooks } = fakePlugin();
  const dir = temp("guard-nogit-");
  const data = temp("guard-install-data-");
  const envFile = path.join(temp("guard-env-"), "env.sh");
  fs.writeFileSync(envFile, "export KEEP=1");
  for (let i = 0; i < 2; i++) run({ dir, data, source: hooks, envFile });
  assert.equal(
    fs.readFileSync(envFile, "utf8"),
    `export KEEP=1\n${PATH_LINE(data)}\n${GH_LINES(data)}`,
  );
  const second = path.join(path.dirname(envFile), "second.sh");
  run({ dir, data, source: hooks, envFile: second });
  assert.equal(fs.readFileSync(second, "utf8").split("\n").filter((l) => l === PATH_LINE(data)).length, 1);
});

test("an env file that already holds the three 2.0.1 lines receives the three new lines once, and a second start appends nothing", () => {
  const { hooks } = fakePlugin();
  const dir = temp("guard-nogit-");
  const data = temp("guard-install-data-");
  const envFile = path.join(temp("guard-env-"), "env.sh");
  const old = `export PATH='${slashed(data)}/shim':"$PATH"\n${GH_LINES(data)}`;
  fs.writeFileSync(envFile, old);
  for (let i = 0; i < 2; i++) run({ dir, data, source: hooks, envFile });
  assert.equal(fs.readFileSync(envFile, "utf8"), `${old}${PATH_LINE(data)}\n${GH_LINES(data)}`);
});

test("install appends no env line without CLAUDE_ENV_FILE or without shim/gh", () => {
  const { root, hooks } = fakePlugin();
  fs.rmSync(path.join(root, "hooks", "shim"), { recursive: true });
  const dir = temp("guard-nogit-");
  const envFile = path.join(temp("guard-env-"), "env.sh");
  run({ dir, data: temp("guard-install-data-"), source: hooks, envFile });
  assert.equal(fs.existsSync(envFile), false);
  const withShim = fakePlugin();
  run({ dir, data: temp("guard-install-data-"), source: withShim.hooks, envFile: undefined });
  assert.equal(fs.existsSync(envFile), false);
});

test("install fails on a data folder that is not an absolute path or cannot be made", () => {
  const { hooks } = fakePlugin();
  assert.throws(() => run({ dir: temp("guard-nogit-"), data: "relative", source: hooks }));
  assert.throws(() => run({ dir: temp("guard-nogit-"), data: undefined, source: hooks }));
  const file = path.join(temp("guard-file-"), "data");
  fs.writeFileSync(file, "x");
  assert.throws(() => run({ dir: temp("guard-nogit-"), data: file, source: hooks }));
});

const NAMES = ["with space", "it's", "a$b", 'q"x', "back`tick"];
const QUIRKS = { skip: process.platform === "win32" && "a path with these characters is not valid on Windows" };

test("the git entry runs in a real shell for a data path with a space, a quote, a dollar sign, a double quote or a backtick", QUIRKS, () => {
  for (const name of NAMES) {
    const repo = newRepo();
    support.writeProfile(repo.root);
    const data = path.join(temp("guard-quirk-"), name);
    install({ dir: repo.root, data, source: HOOKS, gitVersion: "2.54.0", say: () => {} });
    const env = support.envOf(repo.env, { CLAUDE_CODE_CHILD_SESSION: "1" });
    const entry = (input) => spawnSync("sh", ["-c", gitEntry(data), "sh", "origin", "url"], { cwd: repo.root, env, input, encoding: "utf8" });
    const denied = entry("refs/heads/x a refs/heads/main b\n");
    assert.equal(denied.status, 1, `${name}: ${denied.stderr}`);
    assert.match(denied.stderr, /milestone-driver: push into 'main' is blocked\./);
    assert.equal(entry("refs/heads/x a refs/heads/feature b\n").status, 0, name);
    const unset = spawnSync("sh", ["-c", gitEntry(data), "sh"], { cwd: repo.root, env: { ...env, CLAUDE_CODE_CHILD_SESSION: "" }, input: "refs/heads/x a refs/heads/main b\n", encoding: "utf8" });
    assert.equal(unset.status, 0, name);
    fs.rmSync(path.join(data, "guard.js"));
    assert.equal(entry("refs/heads/x a refs/heads/main b\n").status, 0, name);
  }
});

function shellsOf() {
  return ["bash", "zsh"].filter((sh) => spawnSync(sh, ["-c", "true"]).status === 0);
}

test("the env lines work in a real shell for a data path with a space or a quote, and the PATH line for every path", QUIRKS, () => {
  const { hooks } = fakePlugin();
  for (const name of NAMES) {
    const data = path.join(temp("guard-quirk-"), name);
    const envFile = path.join(temp("guard-env-"), "env.sh");
    run({ dir: temp("guard-nogit-"), data, source: hooks, envFile });
    const lines = fs.readFileSync(envFile, "utf8").split("\n");
    assert.deepEqual(lines.slice(0, 3), envLines(data));
    assert.equal(lines[2], `function gh { "${data}/shim/gh" "$@"; }`);
    const callable = !/["$`]/.test(name);
    for (const sh of shellsOf()) {
      // An alias set before the lines would make a `gh()` definition a parse error; unalias runs first.
      const script = `alias gh='echo alias'; . "$ENV_FILE"; command gh pathed; ${callable ? "gh viafunction" : "true"}`;
      const r = spawnSync(sh, ["-c", script], { env: { ...cleanEnv(), ENV_FILE: envFile }, encoding: "utf8" });
      assert.equal(r.status, 0, `${sh} ${name}: ${r.stderr}`);
      assert.ok(r.stdout.includes("shim:pathed"), `${sh} ${name}: ${r.stdout}`);
      if (callable) assert.ok(r.stdout.includes("shim:viafunction"), `${sh} ${name}: ${r.stdout}`);
    }
  }
});

test("on win32 the PATH line holds the shim folder in MSYS form, and the gh function line keeps the drive path", () => {
  const lines = envLines("C:\\Users\\u\\data", "win32");
  assert.ok(lines[0].startsWith("export PATH='/c/Users/u/data/shim'"), lines[0]);
  assert.ok(!lines[0].includes("C:"), lines[0]);
  assert.equal(lines[2], 'function gh { "C:/Users/u/data/shim/gh" "$@"; }');
  assert.ok(envLines("D:\\a b\\it's", "win32")[0].startsWith("export PATH='/d/a b/it'\\''s/shim'"));
});

test("a session install passes no platform, so the PATH line takes the MSYS form from process.platform on win32", () => {
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const lines = envLines("C:\\Users\\u\\data");
    assert.ok(lines[0].startsWith("export PATH='/c/Users/u/data/shim'"), lines[0]);
    assert.equal(lines[2], 'function gh { "C:/Users/u/data/shim/gh" "$@"; }');
  } finally {
    Object.defineProperty(process, "platform", real);
  }
});

test("sourcing the env file drops both stale shim directories from PATH, keeps every other entry in order, and leaves no variable but PATH changed", QUIRKS, () => {
  const { hooks } = fakePlugin();
  const stale = ["/x/milestone-driver/1.35.0/shims", "/y/milestone-driver-other/shim"];
  const lookalikes = ["/x/milestone-driver/1.35.0/shims/bin", "/y/milestone-driver-other/shim2"];
  for (const name of NAMES) {
    const data = path.join(temp("guard-quirk-"), name);
    const envFile = path.join(temp("guard-env-"), "env.sh");
    run({ dir: temp("guard-nogit-"), data, source: hooks, envFile });
    for (const sh of shellsOf()) {
      const sourced = (start) => {
        const script = `PATH=$START_PATH; r=R; o=O; d=D; . "$ENV_FILE"; printf '%s\\n%s\\n%s\\n%s' "$PATH" "$r" "$o" "$d"`;
        return spawnSync(sh, ["-c", script], { env: { ...cleanEnv(), ENV_FILE: envFile, START_PATH: start.join(":") }, encoding: "utf8" });
      };
      const mixed = sourced([stale[0], "/keep/a", stale[1], lookalikes[0], "/keep/with space", lookalikes[1], "", "/keep/b"]);
      const want = [`${data}/shim`, "/keep/a", lookalikes[0], "/keep/with space", lookalikes[1], "", "/keep/b"].join(":");
      assert.equal(mixed.stdout, `${want}\nR\nO\nD`, `${sh} ${name}: ${mixed.stderr}`);
      const plain = sourced(["/usr/bin", "/bin"]);
      assert.equal(plain.stdout, `${data}/shim:/usr/bin:/bin\nR\nO\nD`, `${sh} ${name}: ${plain.stderr}`);
    }
  }
});

test("hook support: writeProfile writes an object or a string as given, and envOf prepends node and drops an undefined key", () => {
  const dir = temp("hook-support-");
  support.writeProfile(dir, { a: 1 });
  const file = path.join(dir, ".milestone-config", "driver.json");
  assert.equal(fs.readFileSync(file, "utf8"), '{"a":1}');
  support.writeProfile(dir, "not json");
  assert.equal(fs.readFileSync(file, "utf8"), "not json");
  support.writeProfile(dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), support.PROFILE);
  const env = support.envOf({ PATH: "/bin", KEEP: "1", DROP: "1" }, { DROP: undefined, ADD: "2" });
  assert.equal(env.PATH, `${path.dirname(process.execPath)}${path.delimiter}/bin`);
  assert.deepEqual([env.KEEP, env.DROP, env.ADD], ["1", undefined, "2"]);
});

test("hook support: hookCommand fills the plugin root of the first or the matcher's entry, and copyPlugin leaves read-config.js out on request", () => {
  const first = support.hookCommand("SessionStart", undefined, "/root");
  assert.equal(first.command, "node");
  assert.equal(first.args[0], "/root/hooks/guard.js");
  const edit = support.hookCommand("PreToolUse", "Write|Edit|NotebookEdit");
  assert.equal(edit.args[0], `${support.PLUGIN}/hooks/guard.js`);
  assert.equal(edit.group.matcher, "Write|Edit|NotebookEdit");
  const dir = temp("copy-plugin-");
  support.copyPlugin(dir, { readConfig: false });
  assert.ok(fs.existsSync(path.join(dir, "hooks", "guard.js")));
  assert.equal(fs.existsSync(path.join(dir, "scripts")), false);
  support.copyReadConfig(dir);
  assert.ok(fs.existsSync(path.join(dir, "scripts", "read-config.js")));
});
