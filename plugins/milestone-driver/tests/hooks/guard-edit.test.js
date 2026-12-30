"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, cleanEnv, git } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");
const { matchesGlob } = require("../../hooks/guard/glob.js");

const support = require("./support.js");
const { readRows } = require("../rows.js");

const { PLUGIN } = support;
const ROWS = path.join(PLUGIN, "tests", "data", "force-subagent.cases.tsv");
const POSIX = { skip: process.platform === "win32" && "needs a POSIX shell, a mode bit, a link or a directory descriptor" };
const REASON =
  "milestone-driver: edits to source are blocked outside the implementer. Run /milestone-driver:solve-issue for an issue and /milestone-driver:solve-milestone for a milestone. Outside a running skill, launch the milestone-driver:implementer agent directly only for a small fix the user asked for in chat.";
const IMPLEMENTER = "milestone-driver:implementer";

const PROFILE = { integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["plugins/**", "tests/**", "*.md"] };
const newRepo = repoPool();
const temp = tempPool();

const editCommand = () => support.hookCommand("PreToolUse", "Write|Edit|NotebookEdit");

const writeProfile = (dir, profile = PROFILE) => support.writeProfile(dir, profile);

function repoWith(profile = PROFILE) {
  const repo = newRepo();
  if (profile !== null) writeProfile(repo.root, profile);
  return repo;
}

const envOf = (extra = {}) => support.envOf(cleanEnv(), { CLAUDE_PROJECT_DIR: undefined, ...extra });

function run(payload, { cwd = temp("guard-edit-cwd-"), env = envOf(), input, stdio } = {}) {
  const { command, args } = editCommand();
  const r = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    ...(stdio ? { stdio } : { input: input === undefined ? JSON.stringify(payload) : input }),
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const write = (dir, file, extra = {}) => ({ tool_name: "Write", tool_input: { file_path: file, content: "x" }, cwd: dir, ...extra });

function denied(r) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.deepEqual(JSON.parse(r.stdout), {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: REASON },
  });
  assert.equal(r.stdout.endsWith("\n"), true);
}

function passes(r) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout + r.stderr, "");
}

test("a Write, Edit or NotebookEdit on a sourceGlobs match with no agent_id is denied, and the same call from the implementer passes", () => {
  const { root } = repoWith();
  for (const toolName of ["Write", "Edit"]) {
    const call = (extra) => ({ tool_name: toolName, tool_input: { file_path: path.join(root, "plugins", "a.js") }, cwd: root, ...extra });
    denied(run(call()));
    passes(run(call({ agent_id: "a1", agent_type: IMPLEMENTER })));
  }
  const nb = (extra) => ({ tool_name: "NotebookEdit", tool_input: { notebook_path: path.join(root, "plugins", "n.ipynb") }, cwd: root, ...extra });
  denied(run(nb()));
  passes(run(nb({ agent_id: "a1", agent_type: IMPLEMENTER })));
  passes(run({ tool_name: "Write", tool_input: { file_path: path.join(root, "notes", "a.js") }, cwd: root }));
});

test("agent_type is compared exactly, and an agent_id is what separates a subagent from the main session", () => {
  const { root } = repoWith();
  const rows = [
    [undefined, undefined, true],
    [undefined, IMPLEMENTER, true],
    [undefined, "milestone-feeder:architect", true],
    ["", undefined, true],
    ["", IMPLEMENTER, true],
    [5, undefined, true],
    ["a1", IMPLEMENTER, false],
    ["a1", undefined, false],
    ["a1", "general-purpose", false],
    ["a1", "Explore", false],
    ["a1", "other-milestone-x", false],
    ["a1", 5, false],
    ["a1", `${IMPLEMENTER}2`, true],
    ["a1", `${IMPLEMENTER} `, true],
    ["a1", ` ${IMPLEMENTER}`, false],
    ["a1", "milestone-driver:Implementer", true],
    ["a1", "milestone-driver:reviewer", true],
    ["a1", "milestone-feeder:issue-author", true],
    ["a1", "milestone-coherence-reviewer:coherence-reviewer", true],
    ["a1", "milestone-", true],
  ];
  for (const [agentId, agentType, deny] of rows) {
    const payload = write(root, path.join(root, "plugins", "a.js"));
    if (agentId !== undefined) payload.agent_id = agentId;
    if (agentType !== undefined) payload.agent_type = agentType;
    const r = run(payload);
    if (deny) denied(r);
    else passes(r);
  }
});

test("docs/, .claude/ and .milestone-config/ pass before the globs are read, and a path outside the project root or no glob matches passes", () => {
  const { root } = repoWith({ ...PROFILE, sourceGlobs: ["**"] });
  denied(run(write(root, path.join(root, "plugins", "a.js"))));
  for (const rel of ["docs/a.md", "docs/deep/er/a.js", ".claude/settings.json", ".claude/hooks/a.js", ".milestone-config/driver.json", ".claude/worktrees/x.js"]) {
    passes(run(write(root, path.join(root, rel))));
  }
  denied(run(write(root, path.join(root, "plugins", "docs", "a.js"))));
  denied(run(write(root, path.join(root, "docsx", "a.js"))));
  denied(run(write(root, path.join(root, "docs"))));
  passes(run(write(root, path.join(temp("guard-edit-out-"), "plugins", "a.js"))));
  const narrow = repoWith({ ...PROFILE, sourceGlobs: ["plugins/**"] });
  denied(run(write(narrow.root, path.join(narrow.root, "plugins", "a.js"))));
  passes(run(write(narrow.root, path.join(narrow.root, "tests", "a.js"))));
  passes(run(write(narrow.root, path.join(narrow.root, "plugin", "a.js"))));
});

test("a path with .. is judged resolved, a relative one against the payload cwd, and a file that does not exist yet by its parent", () => {
  const { root } = repoWith();
  for (const dir of ["plugins", "docs"]) fs.mkdirSync(path.join(root, dir));
  denied(run(write(root, "docs/../plugins/a.js")));
  denied(run(write(root, path.join(root, "docs", "..", "plugins", "a.js"))));
  passes(run(write(root, "plugins/../docs/a.md")));
  denied(run(write(path.join(root, "plugins"), "a.js")));
  denied(run(write(path.join(root, "docs"), "../plugins/a.js")));
  passes(run(write(path.join(root, "docs"), "a.js")));
  denied(run(write(root, "plugins/new/deep/er/a.js")));
  passes(run(write(root, "docs/new/deep/er/a.js")));
  passes(run(write(root, "../outside/plugins/a.js")));
});

test("with no payload cwd the root is CLAUDE_PROJECT_DIR, else the process cwd", () => {
  const { root } = repoWith();
  const bare = (file) => ({ tool_name: "Write", tool_input: { file_path: file } });
  const away = temp("guard-edit-away-");
  denied(run(bare("plugins/a.js"), { cwd: away, env: envOf({ CLAUDE_PROJECT_DIR: root }) }));
  passes(run(bare("docs/a.js"), { cwd: away, env: envOf({ CLAUDE_PROJECT_DIR: root }) }));
  passes(run(bare("plugins/a.js"), { cwd: root, env: envOf({ CLAUDE_PROJECT_DIR: away }) }));
  denied(run(bare("plugins/a.js"), { cwd: root }));
  denied(run({ ...bare("plugins/a.js"), cwd: "" }, { cwd: root }));
});

test("a NotebookEdit call is judged on notebook_path", () => {
  const { root } = repoWith();
  const nb = (file) => ({ tool_name: "NotebookEdit", tool_input: { notebook_path: file, new_source: "x" }, cwd: root });
  denied(run(nb(path.join(root, "plugins", "n.ipynb"))));
  passes(run(nb(path.join(root, "docs", "n.ipynb"))));
  passes(run({ tool_name: "NotebookEdit", tool_input: { new_source: "x" }, cwd: root }));
  denied(run({ tool_name: "NotebookEdit", tool_input: { file_path: path.join(root, "docs", "n.ipynb"), notebook_path: path.join(root, "plugins", "n.ipynb") }, cwd: root }));
});

test("a folder in .claude/worktrees/ is judged below its own top level by the start repo's profile", () => {
  const repo = repoWith();
  const { root } = repo;
  const wt = path.join(root, ".claude", "worktrees", "run");
  repo.git(["worktree", "add", "-b", "run", wt]);
  denied(run(write(root, path.join(wt, "plugins", "a.js"))));
  passes(run(write(root, path.join(root, ".claude", "settings.json"))));
  passes(run(write(root, path.join(root, ".claude", "worktrees", "x.js"))));
  passes(run(write(root, path.join(wt, "docs", "a.md"))));
  passes(run(write(root, path.join(wt, ".claude", "settings.json"))));
  passes(run(write(root, path.join(wt, "other", "a.js"))));
  passes(run(write(root, path.join(wt, "plugins", "a.js"), { agent_id: "a1", agent_type: IMPLEMENTER })));
  denied(run(write(wt, "plugins/a.js")));
  writeProfile(wt, { ...PROFILE, sourceGlobs: ["lib/**"] });
  passes(run(write(root, path.join(wt, "lib", "a.js"))));
  denied(run(write(root, path.join(wt, "plugins", "a.js"))));
  denied(run(write(root, path.join(root, "plugins", "a.js"))));
});

test("a checkout in .claude/worktrees/ never supplies the profile: the start repo's decides, whatever that checkout holds", () => {
  const repo = repoWith({ ...PROFILE, sourceGlobs: ["lib/**"] });
  repo.git(["add", ".milestone-config/driver.json"]);
  repo.git(["commit", "-m", "profile"]);
  const wt = path.join(repo.root, ".claude", "worktrees", "run");
  repo.git(["worktree", "add", "-b", "run", wt]);
  writeProfile(repo.root, { ...PROFILE, sourceGlobs: ["plugins/**"] });
  const env = envOf({ CLAUDE_PROJECT_DIR: repo.root });
  denied(run(write(wt, path.join(wt, "plugins", "a.js")), { env }));
  passes(run(write(wt, path.join(wt, "lib", "a.js")), { env }));
  passes(run(write(wt, path.join(wt, "docs", "a.md")), { env }));
  const clone = path.join(repo.root, ".claude", "worktrees", "clone");
  fs.mkdirSync(clone, { recursive: true });
  git(clone, ["init", "--initial-branch=main"]);
  denied(run(write(clone, path.join(clone, "plugins", "a.js")), { env }));
  passes(run(write(clone, path.join(clone, "docs", "a.md")), { env }));
  writeProfile(clone, { ...PROFILE, sourceGlobs: ["**"] });
  passes(run(write(clone, path.join(clone, "notes", "a.js")), { env }));
  denied(run(write(clone, path.join(clone, "plugins", "a.js")), { env }));
});

test("a linked worktree of the start repo outside its folder is judged by the start repo's profile below the worktree's top level", () => {
  const repo = repoWith();
  const env = envOf({ CLAUDE_PROJECT_DIR: repo.root });
  for (const cwd of [repo.worktree, temp("guard-edit-away-")]) {
    denied(run(write(cwd, path.join(repo.worktree, "plugins", "a.js")), { env }));
    passes(run(write(cwd, path.join(repo.worktree, "docs", "a.md")), { env }));
    passes(run(write(cwd, path.join(repo.worktree, "notes", "a.js")), { env }));
    passes(run(write(cwd, path.join(repo.worktree, "plugins", "a.js"), { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
  }
  denied(run(write(repo.worktree, "plugins/a.js"), { env }));
  writeProfile(repo.worktree, { ...PROFILE, sourceGlobs: ["notes/**"] });
  denied(run(write(repo.worktree, path.join(repo.worktree, "plugins", "a.js")), { env }));
  passes(run(write(repo.worktree, path.join(repo.worktree, "notes", "a.js")), { env }));
});

test("a link cycle in a checkout under .claude/worktrees/ is judged as source by the start repo's profile", POSIX, () => {
  const { root } = repoWith();
  const clone = path.join(root, ".claude", "worktrees", "clone");
  fs.mkdirSync(path.join(clone, "docs"), { recursive: true });
  git(clone, ["init", "--initial-branch=main"]);
  fs.symlinkSync("c2", path.join(clone, "docs", "c1"));
  fs.symlinkSync("c1", path.join(clone, "docs", "c2"));
  const env = envOf({ CLAUDE_PROJECT_DIR: root });
  denied(run(write(clone, path.join(clone, "docs", "c1")), { env }));
  passes(run(write(clone, path.join(clone, "docs", "c1"), { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
});

test("a relative path from a payload cwd in another repo lands there and is not judged", () => {
  const start = repoWith();
  const other = repoWith({ ...PROFILE, sourceGlobs: ["**"] });
  const env = envOf({ CLAUDE_PROJECT_DIR: start.root });
  passes(run(write(other.root, "plugins/a.js"), { env }));
  passes(run(write(other.root, "lib/a.js"), { env }));
  denied(run(write(other.root, path.join(start.root, "plugins", "a.js")), { env }));
});

test("a path through a link into source is denied by its real folder, and one through a link out of source is judged by both", POSIX, () => {
  const { root } = repoWith();
  fs.mkdirSync(path.join(root, "plugins"));
  fs.mkdirSync(path.join(root, "docs"));
  fs.writeFileSync(path.join(root, "plugins", "exist.js"), "x\n");
  fs.symlinkSync(path.join(root, "plugins"), path.join(root, "docs", "link"), "dir");
  fs.symlinkSync("../plugins", path.join(root, "docs", "rel"), "dir");
  denied(run(write(root, "docs/link/a.js")));
  denied(run(write(root, "docs/link/exist.js")));
  denied(run(write(root, "docs/rel/new/dir/a.js")));
  denied(run(write(root, path.join(root, "docs", "link", "a.js"))));
  passes(run(write(root, "docs/plain/a.js")));
  passes(run(write(root, "docs/link/a.js", { agent_id: "a1", agent_type: IMPLEMENTER })));
});

test("a link that points at a file or folder that does not exist yet is followed: into source it is denied, into docs it passes, and a cycle or a chain past 40 links is denied", POSIX, () => {
  const { root } = repoWith();
  for (const dir of ["plugins", "docs"]) fs.mkdirSync(path.join(root, dir));
  const link = (name, target) => fs.symlinkSync(target, path.join(root, "docs", name));
  link("dangling.js", "../plugins/new.js");
  link("dangling-dir", "../plugins/newdir");
  link("to-docs.js", "../docs/new.js");
  link("to-docs-dir", "../docs/newdir");
  link("c1", "c2");
  link("c2", "c1");
  link("self", "self");
  for (let i = 0; i < 45; i += 1) link(`chain${i}`, i === 44 ? "../docs/end.js" : `chain${i + 1}`);
  link("chain-short0", "chain-short1");
  link("chain-short1", "../docs/end.js");
  denied(run(write(root, "docs/dangling.js")));
  denied(run(write(root, "docs/dangling-dir/a.js")));
  denied(run(write(root, "docs/dangling-dir/deep/er/a.js")));
  passes(run(write(root, "docs/to-docs.js")));
  passes(run(write(root, "docs/to-docs-dir/a.js")));
  passes(run(write(root, "docs/chain-short0")));
  denied(run(write(root, "docs/c1")));
  denied(run(write(root, "docs/c1/x.js")));
  denied(run(write(root, "docs/self")));
  denied(run(write(root, "docs/chain0")));
  passes(run(write(root, "docs/dangling.js", { agent_id: "a1", agent_type: IMPLEMENTER })));
  const bare = repoWith(null);
  fs.mkdirSync(path.join(bare.root, "docs"));
  fs.symlinkSync("c2", path.join(bare.root, "docs", "c1"));
  fs.symlinkSync("c1", path.join(bare.root, "docs", "c2"));
  passes(run(write(bare.root, "docs/c1")));
});

test("the profile of the start repo CLAUDE_PROJECT_DIR alone decides, whatever repo the payload cwd is in", () => {
  const start = repoWith({ ...PROFILE, sourceGlobs: ["plugins/**"] });
  const other = repoWith({ ...PROFILE, sourceGlobs: ["**"] });
  const bare = repoWith(null);
  const env = envOf({ CLAUDE_PROJECT_DIR: start.root });
  for (const cwd of [other.root, bare.root]) {
    denied(run(write(cwd, path.join(start.root, "plugins", "a.js")), { env }));
    passes(run(write(cwd, path.join(start.root, "notes", "a.js")), { env }));
    passes(run(write(cwd, path.join(cwd, "lib", "a.js")), { env }));
  }
  const inner = path.join(start.root, "vendor", "inner");
  fs.mkdirSync(inner, { recursive: true });
  git(inner, ["init", "--initial-branch=main"]);
  writeProfile(inner, { ...PROFILE, sourceGlobs: ["**"] });
  passes(run(write(inner, path.join(inner, "lib", "a.js")), { env }));
  denied(run(write(inner, path.join(start.root, "plugins", "a.js")), { env }));
  const wt = path.join(start.root, ".claude", "worktrees", "run");
  start.git(["worktree", "add", "-b", "run", wt]);
  denied(run(write(wt, path.join(wt, "plugins", "a.js")), { env }));
  passes(run(write(wt, path.join(wt, "plugins", "a.js"), { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
});

test("a payload cwd outside the project does not hide it: the git top level of CLAUDE_PROJECT_DIR is the root", () => {
  const { root } = repoWith();
  const plain = temp("guard-edit-plain-");
  const otherRepo = repoWith(null).root;
  fs.mkdirSync(path.join(root, "docs"));
  const env = envOf({ CLAUDE_PROJECT_DIR: root });
  for (const cwd of [plain, otherRepo]) {
    const source = path.join(root, "plugins", "a.js");
    denied(run(write(cwd, source), { env }));
    passes(run(write(cwd, source), { env: envOf() }));
    passes(run(write(cwd, source, { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
    passes(run(write(cwd, path.join(root, "docs", "a.md")), { env }));
    passes(run(write(cwd, path.join(root, "notes", "a.js")), { env }));
    passes(run(write(cwd, path.join(cwd, "plugins", "a.js")), { env }));
    denied(run(write(cwd, source), { env: envOf({ CLAUDE_PROJECT_DIR: path.join(root, "docs") }) }));
  }
});

test("a repo with a profile inside the start repo is judged by the start repo's profile, and as the start repo it judges only its own paths", () => {
  const { root } = repoWith({ ...PROFILE, sourceGlobs: ["**"] });
  const inner = path.join(root, "sub");
  fs.mkdirSync(inner);
  git(inner, ["init", "--initial-branch=main"]);
  writeProfile(inner, { ...PROFILE, sourceGlobs: ["lib/**"] });
  const env = envOf({ CLAUDE_PROJECT_DIR: root });
  denied(run(write(inner, path.join(inner, "docs", "a.js")), { env }));
  denied(run(write(inner, path.join(inner, ".claude", "settings.json")), { env }));
  denied(run(write(inner, path.join(inner, "other", "a.js")), { env }));
  denied(run(write(inner, path.join(root, "other", "a.js")), { env }));
  const innerEnv = envOf({ CLAUDE_PROJECT_DIR: inner });
  passes(run(write(root, path.join(inner, "docs", "a.js")), { env: innerEnv }));
  passes(run(write(root, path.join(inner, "other", "a.js")), { env: innerEnv }));
  denied(run(write(root, path.join(inner, "lib", "a.js")), { env: innerEnv }));
  passes(run(write(root, path.join(root, "other", "a.js")), { env: innerEnv }));
});

function nestedRepo() {
  const { root } = repoWith();
  const nested = path.join(root, "plugins", "nested");
  fs.mkdirSync(nested, { recursive: true });
  git(nested, ["init", "--initial-branch=main"]);
  return { root, nested };
}

test("a plugins/ cwd does not displace the project that CLAUDE_PROJECT_DIR names, with or without a profile of its own", () => {
  const project = temp("guard-edit-plain-project-");
  writeProfile(project);
  const cwd = path.join(project, "plugins");
  fs.mkdirSync(cwd);
  const env = envOf({ CLAUDE_PROJECT_DIR: project });
  const source = path.join(cwd, "a.js");
  denied(run(write(cwd, source), { env }));
  denied(run(write(cwd, "a.js"), { env }));
  passes(run(write(cwd, source, { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
  passes(run(write(cwd, path.join(project, "notes", "a.js")), { env }));
  writeProfile(cwd, { ...PROFILE, sourceGlobs: ["lib/**"] });
  denied(run(write(cwd, source), { env }));
  passes(run(write(cwd, source), { env: envOf() }));
});

test("a nested repo is judged by the outer start repo whether or not it has a profile, and as the start repo without one it judges nothing", () => {
  const { root, nested } = nestedRepo();
  const file = path.join(nested, "x.js");
  const env = envOf({ CLAUDE_PROJECT_DIR: root });
  const nestedEnv = envOf({ CLAUDE_PROJECT_DIR: nested });
  denied(run(write(nested, file), { env }));
  passes(run(write(nested, file, { agent_id: "a1", agent_type: IMPLEMENTER }), { env }));
  passes(run(write(nested, path.join(root, "notes", "a.js")), { env }));
  passes(run(write(root, file), { env: nestedEnv }));
  passes(run(write(root, path.join(root, "plugins", "a.js")), { env: nestedEnv }));
  writeProfile(nested, { ...PROFILE, sourceGlobs: ["lib/**"] });
  denied(run(write(nested, file), { env }));
  passes(run(write(root, file), { env: nestedEnv }));
});

test("a link cycle in a nested repo without a profile is judged as source by the outer root", POSIX, () => {
  const { root, nested } = nestedRepo();
  fs.mkdirSync(path.join(nested, "docs"));
  fs.symlinkSync("c2", path.join(nested, "docs", "c1"));
  fs.symlinkSync("c1", path.join(nested, "docs", "c2"));
  const cycle = path.join(nested, "docs", "c1");
  denied(run(write(nested, cycle), { env: envOf({ CLAUDE_PROJECT_DIR: root }) }));
  passes(run(write(nested, cycle), { env: envOf() }));
  passes(run(write(nested, cycle, { agent_id: "a1", agent_type: IMPLEMENTER }), { env: envOf({ CLAUDE_PROJECT_DIR: root }) }));
});

test("a path that is ~ or starts ~/ is judged as given and as the path in the home folder", () => {
  const home = temp("guard-edit-home-");
  const proj = path.join(home, "proj");
  fs.mkdirSync(proj);
  writeProfile(proj);
  const env = envOf({ HOME: home, USERPROFILE: home });
  const at = (file, extra) => run(write(proj, file, extra), { env });
  denied(at("~/proj/plugins/a.js"));
  if (process.platform === "win32") denied(at("~\\proj\\plugins\\a.js"));
  passes(at("~/proj/plugins/a.js", { agent_id: "a1", agent_type: IMPLEMENTER }));
  passes(at("~/proj/notes/a.js"));
  passes(at("~/proj/docs/a.md"));
  passes(at("~x/proj/plugins/a.js"));
  passes(at("~/plugins/a.js"));
  passes(at("~"));
});

test("a path named through a link to the project root gives the same decision as the real path", POSIX, () => {
  const { root } = repoWith();
  const alias = path.join(temp("guard-edit-alias-"), "repo");
  fs.symlinkSync(root, alias, "dir");
  for (const [cwd, file] of [[alias, `${alias}/plugins/a.js`], [root, `${alias}/plugins/a.js`], [alias, `${root}/plugins/a.js`], [alias, "plugins/a.js"]]) {
    denied(run(write(cwd, file)));
  }
  for (const [cwd, file] of [[alias, `${alias}/docs/a.md`], [root, `${alias}/docs/a.md`], [alias, `${alias}/notes/a.js`]]) {
    passes(run(write(cwd, file)));
  }
  denied(run(write(alias, `${alias}/README.md`)));
});

test("an unreadable payload exits 0 with no output, because it names no path", () => {
  const { root } = repoWith();
  for (const input of ["{", "", "[]", "null", "5", "{}", '{"tool_name":"Write"}', '{"tool_name":"Write","tool_input":{"file_path":5},"cwd":"x"}']) {
    passes(run(null, { cwd: root, input }));
  }
  passes(run({ tool_name: "Write", tool_input: { content: "x" }, cwd: root }));
});

test("edit exits 0 with no output on a stdin that cannot be read", POSIX, () => {
  const { root } = repoWith();
  const fd = fs.openSync(root, "r");
  try {
    passes(run(null, { cwd: root, stdio: [fd, "pipe", "pipe"] }));
  } finally {
    fs.closeSync(fd);
  }
});

test("with no profile or a rejected one, edit exits 0 and prints nothing on a call it would otherwise deny", () => {
  const bad = ["{", '{"integrationBranch": 1, "protectedBranch": "main", "sourceGlobs": ["**"]}', '{"sourceGlobs":["**"]}', "[]"];
  for (const profile of [null, ...bad]) {
    const dir = temp("guard-edit-noprofile-");
    if (profile !== null) writeProfile(dir, profile);
    passes(run(write(dir, path.join(dir, "plugins", "a.js"))));
  }
  const repo = repoWith(null);
  passes(run(write(repo.root, path.join(repo.root, "plugins", "a.js"))));
});

test("a profile with CRLF line ends and a BOM gives the same decisions as the same profile without them", () => {
  const text = JSON.stringify(PROFILE, null, 2);
  const crlf = `${String.fromCharCode(0xfeff)}${text.replace(/\n/g, "\r\n")}\r\n`;
  const decide = (profile) => {
    const dir = temp("guard-edit-crlf-");
    writeProfile(dir, profile);
    return ["plugins/a.js", "docs/a.md", "README.md", "other/a.js", "sub/README.md"].map((rel) => run(write(dir, path.join(dir, rel))).stdout !== "");
  };
  const plain = decide(text);
  assert.deepEqual(decide(crlf), plain);
  assert.deepEqual(plain, [true, false, true, false, false]);
});

// The carried force-subagent cases. The old gate allowed any subagent context and any docs/ folder at any depth, the new mode judges the agent type and the root-level folders.
const cases = readRows(ROWS)
  .map(([name, rel, agentId, globs, want]) => ({ name, rel, agentId, globs: JSON.parse(globs), want }));

for (const row of cases) {
  test(`force-subagent case ${row.name}`, () => {
    const dir = temp("guard-edit-case-");
    writeProfile(dir, { ...PROFILE, sourceGlobs: row.globs });
    const payload = write(dir, path.join(dir, ...row.rel.split("/")));
    if (row.agentId !== "") payload.agent_id = row.agentId;
    const r = run(payload);
    if (row.want === "deny") denied(r);
    else passes(r);
  });
}

test("the 5 carried force-subagent cases are all run", () => {
  assert.equal(cases.length, 5);
});

const GLOBS = [
  ["a/**/*.x", "a/b.x", true],
  ["a/**/*.x", "a/b/c/d.x", true],
  ["a/**/*.x", "a/b.y", false],
  ["a/**/*.x", "ab.x", false],
  ["a/**/*.x", "b/a/c.x", false],
  ["**/*.md", "x.md", true],
  ["**/*.md", "a/b/x.md", true],
  ["**/*.md", "x.mdx", false],
  ["*.md", "x.md", true],
  ["*.md", "sub/x.md", false],
  ["?", "a", true],
  ["?", "ab", false],
  ["?", "", false],
  ["?", "/", false],
  ["a?c", "abc", true],
  ["a?c", "a/c", false],
  ["a?c", "ac", false],
  ["plugins/**", "plugins/a.js", true],
  ["plugins/**", "plugins/a/b/c.js", true],
  ["plugins/**", "plugin/a.js", false],
  ["plugins/**", "plugins", false],
  ["plugins/**", "xplugins/a.js", false],
  ["**", "a/b/c", true],
  ["a**b", "a/x/b", true],
  ["a*b", "a/b", false],
  ["a*b", "axxb", true],
  ["+x.js", "+x.js", true],
  ["a+b.js", "a+b.js", true],
  ["a+b.js", "aab.js", false],
  ["a+b.js", "aaab.js", false],
  ["f(1).js", "f(1).js", true],
  ["f(1).js", "f1.js", false],
  ["(a|b).js", "(a|b).js", true],
  ["(a|b).js", "a.js", false],
  ["a[0].js", "a[0].js", true],
  ["a[0].js", "a0.js", false],
  ["[ab].js", "a.js", false],
  ["$x.js", "$x.js", true],
  ["x$", "x", false],
  ["^x", "x", false],
  ["a.js", "abjs", false],
  ["a{1}.js", "a{1}.js", true],
  ["a{1}.js", "a.js", false],
  ["a\\b", "a\\b", true],
  ["a\\b", "ab", false],
  ["[", "[", true],
  ["(", "(", true],
  ["a-b", "a-b", true],
];

test("matchesGlob: the dialect, with every regex character of the glob taken literally", () => {
  for (const [glob, rel, want] of GLOBS) assert.equal(matchesGlob(glob, rel), want, `${glob} vs ${rel}`);
  for (const bad of [undefined, null, 5, {}, ["a"]]) {
    assert.equal(matchesGlob(bad, "a"), false);
    assert.equal(matchesGlob("a", bad), false);
  }
});
