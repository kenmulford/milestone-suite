"use strict";

// Shared by begin.test.js, save.test.js and brief.test.js: one world, one gh table and the in-process call of engine.js.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const { spawnSync } = childProcess;

const { repoPool } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");
const { stubPool, skip } = require("../../../../tests/helpers/gh.js");

// In-process calls start git from this process, so it holds no GIT_ variable of the session that runs the tests and reads no global config.
for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

const PLUGIN = path.resolve(__dirname, "..", "..");
const ENGINE = path.join(PLUGIN, "scripts", "engine.js");
const API = "repos/{owner}/{repo}/";
const FIELDS = "number,headRefName,isCrossRepository,mergedAt,body";
const PROFILE = { integrationBranch: "main", protectedBranch: "production", sourceGlobs: ["src/**"] };
const TITLE = "Rewrite: Driver!";
const BASE = "milestone-6-rewrite-driver";
const POSIX = { skip: skip || (process.platform === "win32" && "needs a POSIX shell or a link") };
const T = { skip };

const issue = (number, extra = {}) => ({
  number,
  state: "open",
  title: `issue ${number}`,
  labels: [],
  body: "",
  user: { login: "ken" },
  created_at: "2026-01-01T00:00:00Z",
  milestone: { number: 6 },
  ...extra,
});
const labels = (...names) => names.map((name) => ({ name }));
const openPr = (head, extra = {}) => ({ number: 9, headRefName: head, isCrossRepository: false, body: "", commitMessages: [], ...extra });
const mergedPr = (head, extra = {}) => ({ number: 1, headRefName: head, isCrossRepository: false, mergedAt: "2026-01-02T00:00:00Z", body: "", commitMessages: [], ...extra });

function support() {
  const newRepo = repoPool();
  const temp = tempPool();
  const mkStub = stubPool();
  const engine = () => require(ENGINE);

  function writeFile(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  function world({ profile = PROFILE } = {}) {
    const repo = newRepo();
    const home = temp("engine-home-");
    if (profile !== null) writeFile(path.join(repo.root, ".milestone-config", "driver.json"), JSON.stringify(profile));
    return { repo, root: repo.root, home, git: (...args) => repo.git(args), file: (rel) => path.join(repo.root, rel) };
  }

  // A world with `seed` pushed on main and a run branch there, .milestone-config ignored as in a consumer repo. w.linked makes a worktree of main with the same profile, detached or on a new branch `name`.
  function seededWorld(seed = {}, { branch = BASE, exclude = true } = {}) {
    const w = world();
    if (exclude) writeFile(path.join(w.root, ".git", "info", "exclude"), ".milestone-config/\n");
    const names = Object.keys(seed);
    if (names.length > 0) {
      for (const name of names) writeFile(w.file(name), seed[name]);
      w.git("add", "--", ...names);
      w.git("commit", "-m", "seed");
      w.git("push", "origin", "main");
    }
    w.git("branch", branch);
    w.tip = () => w.git("rev-parse", "--verify", `refs/heads/${branch}`).trim();
    w.linked = (name) => {
      const dir = temp("engine-wt-");
      w.git("worktree", "add", ...(name ? ["-b", name] : ["--detach"]), dir, "main");
      writeFile(path.join(dir, ".milestone-config", "driver.json"), fs.readFileSync(w.file(".milestone-config/driver.json"), "utf8"));
      return dir;
    };
    return w;
  }

  // The rows are what the real gh prints for the argv the engine sends; a call the table does not hold exits 99.
  function table(o = {}) {
    const ms = o.number ?? 6;
    const title = o.title ?? TITLE;
    const rows = [...(o.override ?? [])];
    const add = (match, stdout, status = 0) => rows.push({ match, stdout: JSON.stringify(stdout), status });
    const list = o.issues ?? [];
    add(["api", `${API}milestones?state=all&per_page=100`, "--paginate", "--slurp"], [o.milestones ?? [{ number: ms, title, open_issues: list.length, closed_issues: 0 }]]);
    add(["api", `${API}milestones/${ms}`], { number: ms, title, description: o.description ?? null });
    add(["api", API.slice(0, -1)], { owner: "acme", name: "app" });
    add(["api", `${API}issues?milestone=${ms}&state=all&per_page=100`, "--paginate", "--slurp"], [list]);
    if (o.single) add(["api", `${API}issues/${o.single.number}`], o.single);
    const merged = o.merged ?? [];
    add(["pr", "list", "--state", "merged", "--base", "main", "--limit", "10000", "--json", FIELDS], merged.map(({ commitMessages, ...row }) => row));
    for (const p of [...merged, ...(o.open ?? [])]) {
      add(["api", `${API}pulls/${p.number}/commits?per_page=100`, "--paginate", "--slurp"], [p.commitMessages.map((message) => ({ commit: { message } }))]);
    }
    add(["pr", "list", "--state", "open"], (o.open ?? []).map(({ commitMessages, ...row }) => row));
    for (const i of [...list, ...(o.single ? [o.single] : [])]) {
      const n = i.number;
      add(["api", `${API}issues/${n}/events?per_page=100`, "--paginate", "--slurp"], [(o.events ?? {})[n] ?? []]);
      add(["api", `${API}issues/${n}/comments?per_page=100`, "--paginate", "--slurp"], [(o.comments ?? {})[n] ?? []]);
      if (o.brief) {
        // The GraphQL read holds the title and body the file is made from; unless a test sets them they equal the REST object's.
        const given = (o.edit ?? {})[n];
        const edit = given === null ? null : { title: i.title, body: i.body ?? "", lastEditedAt: null, editor: null, ...given };
        const query = require(path.join(PLUGIN, "scripts", "engine", "brief.js")).QUERY;
        add(["api", "graphql", "-f", `query=${query}`, "-F", "owner={owner}", "-F", "repo={repo}", "-F", `number=${n}`], { data: { repository: { issue: edit } } });
      }
    }
    for (const [login, permission] of Object.entries({ ken: "admin", ...(o.perms ?? {}) })) {
      add(["api", `${API}collaborators/${login}/permission`], { permission });
    }
    return rows;
  }

  function childEnv(w, stub, env = {}, shim) {
    const e = { ...w.repo.env };
    e.PATH = [shim, stub && stub.dir, path.dirname(process.execPath), e.PATH].filter(Boolean).join(path.delimiter);
    Object.assign(e, { HOME: w.home, USERPROFILE: w.home, CLAUDE_CODE_CHILD_SESSION: "1" }, env);
    for (const key of Object.keys(e)) if (e[key] === undefined) delete e[key];
    return e;
  }

  // The in-process call reads the gh stub's table instead of starting the stub's node process for each gh call; the table, its matching, the exit 99 for an unmatched call and the call log are the stub's own.
  function stubbedSpawn(command, args, opts) {
    if (command === "gh") {
      const dir = String((opts && opts.env && opts.env.PATH) || "").split(path.delimiter).find((d) => d && fs.existsSync(path.join(d, "gh")));
      if (dir && fs.existsSync(path.join(dir, "table.json"))) {
        const rows = JSON.parse(fs.readFileSync(path.join(dir, "table.json"), "utf8"));
        fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify({ argv: args, stdin: "" }) + "\n");
        const row = rows.find((r) => r.match.length <= args.length && r.match.every((a, j) => a === args[j]));
        if (!row) return { status: 99, stdout: "", stderr: "gh stub: no table row matches argv " + JSON.stringify(args) + "\n" };
        return { status: row.status || 0, stdout: row.stdout || "", stderr: row.stderr || "" };
      }
    }
    return spawnSync(command, args, opts);
  }

  function withEnv(env, fn) {
    const saved = { ...process.env };
    childProcess.spawnSync = stubbedSpawn;
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env);
    try {
      return fn();
    } finally {
      childProcess.spawnSync = spawnSync;
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  }

  // execute() is main() without the process exit code; a case that has to show the real process runs with spawn.
  function exec(w, args, { stub, env = {}, spawn = false, shim } = {}) {
    const e = childEnv(w, stub, env, shim);
    if (spawn) return spawnSync(process.execPath, [ENGINE, ...args], { cwd: w.home, env: e, encoding: "utf8" });
    return withEnv(e, () => engine().execute(args));
  }

  // One call of a command against the world; `o` is the table, `rest` the flags after --repo.
  function call(w, command, rest, o = {}, opts = {}) {
    const stub = opts.stub ?? mkStub(table(o));
    const r = exec(w, [command, "--repo", w.root, ...rest], { ...opts, stub });
    return { r, stub };
  }

  const begin = (w, o = {}, rest = ["--milestone", "6"], opts = {}) => call(w, "begin", rest, o, opts);
  const save = (w, rest = ["--run", BASE], opts = {}) => exec(w, ["save", "--repo", w.root, ...rest], opts);
  const brief = (w, o = {}, rest = ["--milestone", "6"], opts = {}) => call(w, "brief", rest, { brief: true, ...o }, opts);

  function parsed(r, status = 0) {
    assert.equal(r.status, status, r.stdout + r.stderr);
    const out = r.stdout.split("\n").filter(Boolean);
    assert.equal(out.length, 1, r.stdout);
    assert.equal(r.stderr, "");
    return JSON.parse(out[0]);
  }

  function stopped(r, pattern) {
    const line = parsed(r, 1);
    assert.deepEqual(Object.keys(line), ["stop"]);
    assert.match(line.stop, pattern);
    assert.ok(!/[\r\n]/.test(line.stop));
    return line.stop;
  }

  function usage(r, pattern) {
    const line = parsed(r, 2);
    assert.deepEqual(Object.keys(line), ["error"]);
    assert.match(line.error, pattern);
  }

  // A commit chain that no checkout sees: each message is one commit on `parent`, and the tip is returned.
  function plant(w, messages, parent = "origin/main") {
    let tip = w.git("rev-parse", parent).trim();
    const tree = w.git("rev-parse", `${tip}^{tree}`).trim();
    for (const message of messages) tip = w.git("commit-tree", tree, "-p", tip, "-m", message).trim();
    return tip;
  }
  const plantLocal = (w, name, messages, parent) => {
    const sha = plant(w, messages, parent);
    w.git("update-ref", `refs/heads/${name}`, sha);
    return sha;
  };
  const plantRemote = (w, name, messages, parent) => {
    const sha = plant(w, messages, parent);
    w.git("update-ref", `refs/remotes/origin/${name}`, sha);
    return sha;
  };

  // origin/main moves ahead of the local ref until the next fetch.
  function advanceOrigin(w, name = "ahead.txt") {
    const wt = w.repo.worktree;
    fs.writeFileSync(path.join(wt, name), "ahead\n");
    w.repo.git(["add", name], wt);
    w.repo.git(["commit", "-m", `add ${name}`], wt);
    w.repo.git(["push", "origin", "work:main"], wt);
    return w.git("rev-parse", "work").trim();
  }

  const sha = (w, ref) => w.git("rev-parse", "--verify", "--quiet", ref).trim();
  const exists = (w, ref) => {
    try {
      w.git("rev-parse", "--verify", "--quiet", ref);
      return true;
    } catch {
      return false;
    }
  };
  const head = (w) => w.git("symbolic-ref", "-q", "HEAD").trim();
  const refs = (w) => w.git("for-each-ref", "--format=%(refname) %(objectname)").trim();
  const runFolder = (w, branch = BASE) => path.join(w.root, ".milestone-config", ".runtime", "driver", branch.replaceAll("/", "-"));

  // A git in front of the real one: before the named subcommand runs, `before` (sh) runs with REAL set to the real git; `replace` makes the subcommand a no-op that exits 0.
  function shimGit(name, sub, { before = "", replace = false } = {}) {
    const dir = temp("git-shim-");
    const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    const body = [
      "#!/bin/sh",
      // Apple's /usr/bin/git finds the real git through PATH, so the shim's own folder leaves PATH first.
      'SELF=$(dirname "$0")',
      "PATH=$(printf '%s' \"$PATH\" | tr ':' '\\n' | grep -vxF \"$SELF\" | paste -sd: -)",
      "export PATH",
      `REAL='${real}'`,
      "export REAL",
      `for a in "$@"; do if [ "$a" = '${sub}' ]; then`,
      before,
      replace ? "exit 0" : "break",
      "fi; done",
      'exec "$REAL" "$@"',
      "",
    ].join("\n");
    fs.writeFileSync(path.join(dir, "git"), body, { mode: 0o755 });
    return dir;
  }

  // A committed and pushed submodule `sub`; with `hide`, `ignore = all` in .gitmodules and diff.ignoreSubmodules=all hide it from a status that follows the configuration.
  function addSubmodule(w, { hide = false } = {}) {
    const inner = newRepo();
    w.git("-c", "protocol.file.allow=always", "submodule", "add", inner.root, "sub");
    if (hide) {
      w.git("config", "-f", ".gitmodules", "submodule.sub.ignore", "all");
      w.git("config", "diff.ignoreSubmodules", "all");
    }
    w.git("add", ".gitmodules");
    w.git("commit", "-m", "add the submodule");
    w.git("push", "origin", "main");
    return path.join(w.root, "sub");
  }

  return { world, seededWorld, table, exec, addSubmodule, call, begin, save, brief, parsed, stopped, usage, plant, plantLocal, plantRemote, advanceOrigin, sha, exists, head, refs, runFolder, shimGit, mkStub, temp, writeFile };
}

module.exports = { support, PLUGIN, API, PROFILE, TITLE, BASE, POSIX, T, issue, labels, openPr, mergedPr };
