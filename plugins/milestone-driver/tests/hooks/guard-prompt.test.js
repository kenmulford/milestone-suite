"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, cleanEnv } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");

const support = require("./support.js");

const { PLUGIN, HOOKS, PROFILE, writeProfile } = support;
const REASON = (tool) =>
  `milestone-driver: '${tool}' is denied because this run is unattended and a permission prompt cannot be answered.`;
const DENY = (tool) =>
  `${JSON.stringify({
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: REASON(tool) } },
  })}\n`;
const AUTO = { permission_mode: "auto", agent_type: "milestone-driver:implementer", tool_name: "Bash" };

const temp = tempPool();
const newRepo = repoPool();

// The PermissionRequest entry exactly as hooks.json holds it, with the one variable Claude Code fills in.
const promptCommand = (pluginRoot = PLUGIN) => support.hookCommand("PermissionRequest", undefined, pluginRoot);

// CLAUDE_PROJECT_DIR is removed unless a case sets it, because the session that runs the tests sets its own.
const envOf = (repo, extra = {}) => support.envOf(repo.env, { CLAUDE_PROJECT_DIR: undefined, ...extra });

// `stdin` is the raw text sent, so a case can send what is not JSON.
function prompt(repo, stdin, { pluginRoot, env } = {}) {
  const { command, args } = promptCommand(pluginRoot);
  return spawnSync(command, args, { cwd: temp("guard-prompt-cwd-"), env: envOf(repo, env), input: stdin, encoding: "utf8" });
}

const withInput = (repo, input, opts) => prompt(repo, JSON.stringify(input), opts);

function assertSilent(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr}`);
  assert.equal(r.stdout + r.stderr, "", label);
}

function profiled() {
  const repo = newRepo();
  writeProfile(repo.root);
  return repo;
}

test("the hooks.json PermissionRequest entry has no matcher, is in exec form and ends in prompt", () => {
  const file = JSON.parse(fs.readFileSync(path.join(HOOKS, "hooks.json"), "utf8"));
  const groups = file.hooks.PermissionRequest;
  assert.equal(groups.length, 1);
  assert.equal("matcher" in groups[0], false);
  assert.deepEqual(groups[0].hooks, [
    { type: "command", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/hooks/guard.js", "prompt"] },
  ]);
});

test("an auto-mode request of a milestone-driver agent with a profile is denied with the reason, as JSON on stdout", () => {
  const repo = profiled();
  const r = withInput(repo, { ...AUTO, cwd: repo.root });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout, DENY("Bash"));
  const other = withInput(repo, { ...AUTO, agent_type: "milestone-driver:planner", tool_name: "mcp__x__y", cwd: repo.root });
  assert.equal(other.stdout, DENY("mcp__x__y"));
});

test("the deny names the tool and no switch, file or setting", () => {
  const repo = profiled();
  const r = withInput(repo, { ...AUTO, tool_name: "Write", cwd: repo.root });
  const message = JSON.parse(r.stdout).hookSpecificOutput.decision.message;
  assert.equal(message, REASON("Write"));
  assert.doesNotMatch(message, /\.json|\.md|settings|switch|permissions|--/i);
});

test("a cwd below the checkout root and a linked worktree still find the profile and deny", () => {
  const repo = profiled();
  fs.mkdirSync(path.join(repo.root, "sub", "deeper"), { recursive: true });
  for (const cwd of [path.join(repo.root, "sub", "deeper"), repo.worktree]) {
    assert.equal(withInput(repo, { ...AUTO, cwd }).stdout, DENY("Bash"), cwd);
  }
});

test("the profile of the start repo CLAUDE_PROJECT_DIR alone decides, whatever repo the payload cwd is in", () => {
  const start = profiled();
  const bare = newRepo();
  const at = (input, cpd) => withInput(start, { ...AUTO, ...input }, { env: { CLAUDE_PROJECT_DIR: cpd } });
  assert.equal(at({ cwd: bare.root }, start.root).stdout, DENY("Bash"));
  assert.equal(at({ cwd: temp("guard-prompt-away-") }, start.root).stdout, DENY("Bash"));
  assert.equal(at({}, start.root).stdout, DENY("Bash"));
  assertSilent(at({ cwd: start.root }, bare.root), "start repo without a profile");
  assert.equal(at({ cwd: start.root }, "").stdout, DENY("Bash"));
});

test("with no profile for the cwd, the input that is denied with one prints nothing", () => {
  const repo = newRepo();
  assertSilent(withInput(repo, { ...AUTO, cwd: repo.root }), "no profile");
  const bare = temp("guard-prompt-bare-");
  assertSilent(withInput(repo, { ...AUTO, cwd: bare }), "no repo, no profile");
  assertSilent(withInput(repo, { ...AUTO, cwd: path.join(bare, "missing") }), "folder that does not exist");
});

test("a profile that read-config.js rejects prints nothing", () => {
  const repo = newRepo();
  writeProfile(repo.root, { integrationBranch: 1 });
  assertSilent(withInput(repo, { ...AUTO, cwd: repo.root }), "rejected profile");
});

test("a throw from readProfile prints nothing, and the same input is denied where read-config.js is present", () => {
  const repo = profiled();
  const input = { ...AUTO, cwd: repo.root };
  assert.equal(withInput(repo, input).stdout, DENY("Bash"));
  // A plugin folder with hooks/ and no read-config.js makes readProfile throw.
  const plugin = temp("guard-prompt-plugin-");
  support.copyPlugin(plugin, { readConfig: false });
  assertSilent(withInput(repo, input, { pluginRoot: plugin }), "readProfile throws");
});

test("empty stdin, stdin that is not JSON and JSON that is not an object print nothing", () => {
  const repo = profiled();
  for (const stdin of ["", "   ", "{", "not json", "[]", "null", "1", '"auto"', "true", JSON.stringify([{ ...AUTO, cwd: repo.root }])]) {
    assertSilent(prompt(repo, stdin), JSON.stringify(stdin));
  }
});

test("with CLAUDE_PROJECT_DIR unset, a cwd that is missing or not a string prints nothing", () => {
  const repo = profiled();
  const { cwd: _unused, ...noCwd } = { ...AUTO, cwd: repo.root };
  assertSilent(withInput(repo, noCwd), "missing cwd");
  for (const cwd of [null, 7, true, [repo.root], { path: repo.root }, ""]) {
    assertSilent(withInput(repo, { ...AUTO, cwd }), JSON.stringify(cwd));
  }
});

test("a tool_name that is missing or not a string prints nothing", () => {
  const repo = profiled();
  const { tool_name: _unused, ...noTool } = { ...AUTO, cwd: repo.root };
  assertSilent(withInput(repo, noTool), "missing tool_name");
  for (const tool_name of [null, 7, true, ["Bash"], { name: "Bash" }, ""]) {
    assertSilent(withInput(repo, { ...AUTO, cwd: repo.root, tool_name }), JSON.stringify(tool_name));
  }
});

test("a permission_mode other than exactly auto prints nothing", () => {
  const repo = profiled();
  const { permission_mode: _unused, ...noMode } = { ...AUTO, cwd: repo.root };
  assertSilent(withInput(repo, noMode), "missing permission_mode");
  for (const permission_mode of ["default", "plan", "acceptEdits", "bypassPermissions", "dontAsk", "Auto", "auto ", " auto", "", null, ["auto"]]) {
    assertSilent(withInput(repo, { ...AUTO, cwd: repo.root, permission_mode }), JSON.stringify(permission_mode));
  }
});

test("an agent_type that is not a string starting milestone-driver: prints nothing, and so does the main session", () => {
  const repo = profiled();
  const { agent_type: _unused, ...mainSession } = { ...AUTO, cwd: repo.root };
  assertSilent(withInput(repo, mainSession), "no agent_type");
  const types = [
    "milestone-drivers:x", "milestone-driver", "milestone-driver-x:y", "Milestone-Driver:implementer", " milestone-driver:implementer",
    "xmilestone-driver:implementer", "milestone-planner:implementer", "general-purpose", "", null, 7, ["milestone-driver:implementer"],
  ];
  for (const agent_type of types) {
    assertSilent(withInput(repo, { ...AUTO, cwd: repo.root, agent_type }), JSON.stringify(agent_type));
  }
});

// What mentions the prompt mode, as a mode name: the call, the file path, or the quoted word.
const MENTION = /guard\.js\s+prompt|guard\/prompt|["'`]prompt["'`]/;
const SCANNED = ["hooks", "scripts", "skills", "agents", "workflows"];
const ALLOWED = ["hooks/guard/prompt.js", "hooks/guard.js", "hooks/hooks.json"];

// The files of the scanned folders that exist, tracked or new, as paths under root with `/` separators, that hold a mention and are not allowed.
function strayMentions(root, allowed = ALLOWED) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const folders = SCANNED.filter((name) => fs.existsSync(path.join(root, name)));
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...folders], {
    cwd: root,
    env: cleanEnv(),
    encoding: "utf8",
    maxBuffer: Infinity,
  });
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.split("\0").filter(Boolean).map((f) => f.replace(/\\/g, "/"));
  return files.filter((rel) => {
    if (allowed.includes(rel)) return false;
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      return false;
    }
    return MENTION.test(text);
  });
}

test("no file of the plugin's scanned folders other than the mode file, the guard.js line and the hooks.json entry mentions the prompt mode", () => {
  assert.deepEqual(strayMentions(PLUGIN), []);
});

test("the mention search finds a seeded extra mention in a scratch folder, in each form, and skips the allowed files", () => {
  const repo = newRepo();
  const files = {
    "hooks/guard/prompt.js": 'module.exports = "prompt";\n',
    "hooks/guard.js": '  "prompt",\n',
    "hooks/hooks.json": '"args": ["guard.js", "prompt"]\n',
    "hooks/guard/session.js": "// see guard/prompt\n",
    "scripts/run.js": "exec('node guard.js prompt');\n",
    "skills/x/SKILL.md": 'the "prompt" mode\n',
    "agents/a.md": "the `prompt` mode\n",
    "workflows/w.js": "const mode = 'prompt';\n",
    "skills/x/clean.md": "a permission prompt is not a mode name\n",
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo.root, rel), text);
  }
  assert.deepEqual(strayMentions(repo.root).sort(), [
    "agents/a.md",
    "hooks/guard/session.js",
    "scripts/run.js",
    "skills/x/SKILL.md",
    "workflows/w.js",
  ]);
  assert.deepEqual(strayMentions(repo.root, [...ALLOWED, "skills/x/SKILL.md"]).includes("skills/x/SKILL.md"), false);
});
